import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import worker from "../deploy/cloudflare/worker.mjs";
import { createAppServer } from "../src/server.mjs";
import { Provider } from "../src/store.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";
import { handleConnectRoutes } from "../src/connect-routes.mjs";
import {
  authenticateRequest,
  verifyJwt,
  resolveExpectedAudience,
  AuthError,
} from "../src/auth.mjs";
import {
  DEFAULT_MODE_URLS,
  ProviderModeError,
  InvalidProviderModeError,
  resolveProviderMode,
  otherProviderMode,
  providerModeUrl,
  isDataApiPath,
} from "../src/mode.mjs";

const { subtle } = webcrypto;
const JWKS_URL = "https://auth.allenlabs.test/.well-known/jwks.json";

function d1(db) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      return {
        run: () => stmt.run(),
        bind: (...args) => ({
          run: () => stmt.run(...args),
          all: () => ({ results: stmt.all(...args) }),
        }),
      };
    },
  };
}

function b64url(input) {
  const buf = typeof input === "string"
    ? Buffer.from(input, "utf8")
    : Buffer.from(input);
  return buf.toString("base64url");
}

async function generateSigningKey(kid = "mode-k1") {
  const pair = await subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const publicJwk = {
    ...(await subtle.exportKey("jwk", pair.publicKey)),
    kid,
    use: "sig",
    alg: "ES256",
  };
  delete publicJwk.key_ops;

  async function sign(payload) {
    const headerB64 = b64url(JSON.stringify({ typ: "JWT", alg: "ES256", kid }));
    const payloadB64 = b64url(JSON.stringify(payload));
    const input = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = await subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, input);
    return `${headerB64}.${payloadB64}.${b64url(new Uint8Array(sig))}`;
  }
  return { publicJwk, sign };
}

function makeJwksFetch(keys) {
  return async () => new Response(JSON.stringify({ keys }), {
    status: 200,
    headers: { "content-type": "application/json", "cache-control": "max-age=300" },
  });
}

function workerReq(path, init = {}, env = {}) {
  return worker.fetch(new Request(`https://example.org${path}`, init), env);
}

// =========================================================================
// 1. Mode parsing & URL helpers
// =========================================================================

test("resolveProviderMode normalizes sealed/connected, accepts unset, and fails closed on invalid values", () => {
  assert.equal(resolveProviderMode(undefined), null);
  assert.equal(resolveProviderMode(null), null);
  assert.equal(resolveProviderMode({}), null);
  assert.equal(resolveProviderMode({ PROVIDER_MODE: "" }), null);
  assert.equal(resolveProviderMode({ PROVIDER_MODE: "   " }), null);

  assert.equal(resolveProviderMode("sealed"), "sealed");
  assert.equal(resolveProviderMode("SEALED"), "sealed");
  assert.equal(resolveProviderMode({ PROVIDER_MODE: "  Connected " }), "connected");
  assert.equal(resolveProviderMode("portal"), "portal");
  assert.equal(resolveProviderMode({ PROVIDER_MODE: "  PORTAL " }), "portal");
  assert.equal(otherProviderMode("sealed"), "connected");
  assert.equal(otherProviderMode("connected"), "sealed");
  assert.equal(otherProviderMode("portal"), null);

  for (const bad of ["hybrid", "all", "both", "seald", 123, true]) {
    assert.throws(
      () => resolveProviderMode({ PROVIDER_MODE: bad }),
      InvalidProviderModeError,
    );
  }

  assert.equal(providerModeUrl("sealed"), "https://sealed.itnory.allenlabs.org");
  assert.equal(providerModeUrl("connected"), "https://connected.itnory.allenlabs.org");
  assert.equal(providerModeUrl("portal"), "https://itnory.allenlabs.org");
  assert.equal(
    providerModeUrl("connected", { CONNECTED_PROVIDER_URL: "https://custom.connected.example/" }),
    "https://custom.connected.example",
  );
  assert.equal(
    providerModeUrl("portal", { PORTAL_PROVIDER_URL: "https://portal.custom.example/" }),
    "https://portal.custom.example",
  );
  // Unsafe URL schemes fall back to defaults.
  assert.equal(
    providerModeUrl("connected", { CONNECTED_PROVIDER_URL: "javascript:alert(1)" }),
    DEFAULT_MODE_URLS.connected,
  );
  assert.equal(
    providerModeUrl("portal", { PORTAL_PROVIDER_URL: "javascript:alert(1)" }),
    DEFAULT_MODE_URLS.portal,
  );

  for (const p of [
    "/records", "/records/r1", "/records/r1/explain", "/search", "/grants", "/grants/g1",
    "/import", "/export", "/explain/r1",
    "/api/sync/notion", "/api/sync/edgeever",
    "/api/connect/notion/test", "/api/connect/edgeever/test",
  ]) {
    assert.equal(isDataApiPath(p), true, `expected data API path: ${p}`);
  }
  for (const p of ["/", "/health", "/api/waitlist", "/api/admin/waitlist", "/api/invites/redeem", "/unknown"]) {
    assert.equal(isDataApiPath(p), false, `expected non-data path: ${p}`);
  }
});

// =========================================================================
// 2. Provider direct mode segregation (src/store.mjs)
// =========================================================================

test("Provider(mode=sealed) allows sealed operations and rejects Connected operations with 403 + connected URL", async () => {
  const p = await new Provider(undefined, { mode: "sealed" }).init();

  // Allowed sealed operations
  const rec = await p.add("alice", {
    profile: "sealed",
    ciphertext: "enc-1",
    provenance: { source: "test" },
  });
  assert.equal((await p.get("alice", rec.id)).ciphertext, "enc-1");
  const updated = await p.update("alice", rec.id, { ciphertext: "enc-2" });
  assert.equal(updated.ciphertext, "enc-2");
  const exp = await p.explain("alice", updated.id);
  assert.equal(exp.chain.length, 2);
  const exported = await p.exportAll("alice");
  assert.equal(exported.records.length, 2);

  // Import of sealed-only bundle succeeds
  const p2 = await new Provider(undefined, { mode: "sealed" }).init();
  const imported = await p2.importAll("alice", exported);
  assert.equal(imported.imported_records, 2);
  assert.equal((await p.forget("alice", updated.id)).removed_count, 1);

  const assertConnectedRedirect = async (fn, label) => {
    await assert.rejects(
      fn,
      err => {
        assert.ok(err instanceof ProviderModeError, label);
        assert.equal(err.status, 403, label);
        assert.equal(err.providerMode, "sealed", label);
        assert.equal(err.requiredMode, "connected", label);
        assert.equal(err.redirectUrl, "https://connected.itnory.allenlabs.org", label);
        assert.match(err.message, /connected\.itnory\.allenlabs\.org/, label);
        return true;
      },
      label,
    );
  };

  // Disallowed Connected operations
  await assertConnectedRedirect(
    () => p.add("alice", { profile: "share", ciphertext: "enc", provenance: { source: "test" } }),
    "add share",
  );
  await assertConnectedRedirect(
    () => p.add("alice", { profile: "assist", content: "plain", provenance: { source: "test" } }),
    "add assist",
  );
  await assertConnectedRedirect(
    () => p.createGrant("alice", { kind: "share", grantee: "bob", scope: "all" }),
    "create share grant",
  );
  await assertConnectedRedirect(
    () => p.createGrant("alice", { kind: "assist", grantee: "ai", scope: "all" }),
    "create assist grant",
  );
  await assertConnectedRedirect(
    () => p.createGrant("alice", { kind: "connector_plaintext", grantee: "notion", scope: ["r1"] }),
    "create connector_plaintext grant",
  );
  await assertConnectedRedirect(
    () => p.revokeGrant("alice", "grant-1"),
    "revoke grant",
  );
  await assertConnectedRedirect(
    () => p.get("bob", rec.id, "bob"),
    "share read via grantee",
  );
  await assertConnectedRedirect(
    () => p.search("alice", "hello"),
    "assist search",
  );
  await assertConnectedRedirect(
    () => p.importAll("alice", {
      spec_version: "0.1",
      records: [
        {
          id: "s-1", owner: "alice", profile: "sealed", content: null, ciphertext: "c",
          type: "fact", provenance: { source: "t" }, derived_from: [], supersedes: null,
          status: "active", created_at: new Date().toISOString(),
        },
        {
          id: "a-1", owner: "alice", profile: "assist", content: "plain", ciphertext: null,
          type: "fact", provenance: { source: "t" }, derived_from: [], supersedes: null,
          status: "active", created_at: new Date().toISOString(),
        },
      ],
      grants: [],
      loss_report: [],
    }),
    "import bundle with assist record",
  );
  // Atomic check: s-1 must NOT have been partially imported
  assert.equal(await p.get("alice", "s-1"), null);

  await assertConnectedRedirect(
    () => p.importAll("alice", {
      spec_version: "0.1",
      records: [],
      grants: [{
        id: "g-1", owner: "alice", kind: "assist", grantee: "ai",
        scope: "all", expires_at: null, revoked: false,
      }],
      loss_report: [],
    }),
    "import bundle with grant",
  );
});

test("Provider(mode=connected) allows Connected operations and rejects Sealed operations with 403 + sealed URL", async () => {
  const p = await new Provider(undefined, { mode: "connected" }).init();

  // Allowed Connected operations
  const assistGrant = await p.createGrant("alice", { kind: "assist", grantee: "ai" });
  const assistRec = await p.add("alice", {
    profile: "assist",
    content: "remember dark mode",
    provenance: { source: "test" },
  });
  assert.equal((await p.search("alice", "dark mode")).length, 1);

  const shareRec = await p.add("alice", {
    profile: "share",
    ciphertext: "shared-enc",
    provenance: { source: "test" },
  });
  const shareGrant = await p.createGrant("alice", {
    kind: "share",
    grantee: "bob",
    scope: [shareRec.id],
  });
  assert.equal((await p.get("bob", shareRec.id, "bob")).ciphertext, "shared-enc");

  const ptGrant = await p.createGrant("alice", {
    kind: "connector_plaintext",
    grantee: "notion",
    scope: [assistRec.id],
  });
  assert.equal(ptGrant.kind, "connector_plaintext");
  await p.revokeGrant("alice", shareGrant.id);
  await p.revokeGrant("alice", assistGrant.id);

  const exported = await p.exportAll("alice");
  const p2 = await new Provider(undefined, { mode: "connected" }).init();
  const imported = await p2.importAll("alice", exported);
  assert.equal(imported.imported_records, 2);

  const assertSealedRedirect = async (fn, label) => {
    await assert.rejects(
      fn,
      err => {
        assert.ok(err instanceof ProviderModeError, label);
        assert.equal(err.status, 403, label);
        assert.equal(err.providerMode, "connected", label);
        assert.equal(err.requiredMode, "sealed", label);
        assert.equal(err.redirectUrl, "https://sealed.itnory.allenlabs.org", label);
        assert.match(err.message, /sealed\.itnory\.allenlabs\.org/, label);
        return true;
      },
      label,
    );
  };

  // Disallowed Sealed operations
  await assertSealedRedirect(
    () => p.add("alice", { profile: "sealed", ciphertext: "enc", provenance: { source: "test" } }),
    "add explicit sealed",
  );
  await assertSealedRedirect(
    () => p.add("alice", { ciphertext: "enc", provenance: { source: "test" } }),
    "add default (sealed) profile",
  );
  await assertSealedRedirect(
    () => p.update("alice", shareRec.id, { profile: "sealed" }),
    "update share to sealed",
  );
  await assertSealedRedirect(
    () => p.importAll("alice", {
      spec_version: "0.1",
      records: [
        {
          id: "c-1", owner: "alice", profile: "share", content: null, ciphertext: "c",
          type: "fact", provenance: { source: "t" }, derived_from: [], supersedes: null,
          status: "active", created_at: new Date().toISOString(),
        },
        {
          id: "s-only", owner: "alice", profile: "sealed", content: null, ciphertext: "c",
          type: "fact", provenance: { source: "t" }, derived_from: [], supersedes: null,
          status: "active", created_at: new Date().toISOString(),
        },
      ],
      grants: [],
      loss_report: [],
    }),
    "import bundle with sealed record",
  );
  assert.equal(await p.get("alice", "c-1"), null);
});

// =========================================================================
// 3. Cloudflare Worker HTTP segregation (REST + Notion + EdgeEver + /health)
// =========================================================================

test("Worker in PROVIDER_MODE=sealed enforces segregation across REST and connector sync routes", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const auth = { authorization: "Bearer alice", "content-type": "application/json" };

  let upstreamCalls = 0;
  const mockFetch = async () => {
    upstreamCalls++;
    return Response.json({ id: `remote-${upstreamCalls}` }, { status: 201 });
  };
  const env = { DB, PROVIDER_MODE: "sealed", fetch: mockFetch };

  // /health reports mode
  assert.deepEqual(await (await workerReq("/health", {}, env)).json(), {
    status: "ok",
    mode: "sealed",
  });

  // Sealed record CRUD + ciphertext connector sync succeed
  const createdRes = await workerReq("/records", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ profile: "sealed", ciphertext: "sealed-blob", provenance: { source: "app" } }),
  }, env);
  assert.equal(createdRes.status, 201);
  const sealedRec = await createdRes.json();

  const notionSealedSync = await workerReq("/api/sync/notion", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ token: "ntn_ok", database_id: "db-1" }),
  }, env);
  assert.equal(notionSealedSync.status, 200);
  assert.equal((await notionSealedSync.json()).pushed, 1);

  const eeSealedSync = await workerReq("/api/sync/edgeever", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok" }),
  }, env);
  assert.equal(eeSealedSync.status, 200);
  assert.equal((await eeSealedSync.json()).pushed, 1);
  assert.equal(upstreamCalls, 2);

  // Connected REST operations return 403 + connected.itnory.allenlabs.org
  const forbiddenRequests = [
    ["POST share record", "/records", {
      method: "POST", headers: auth,
      body: JSON.stringify({ profile: "share", ciphertext: "x", provenance: { source: "app" } }),
    }],
    ["POST assist record", "/records", {
      method: "POST", headers: auth,
      body: JSON.stringify({ profile: "assist", content: "plain", provenance: { source: "app" } }),
    }],
    ["POST share grant", "/grants", {
      method: "POST", headers: auth,
      body: JSON.stringify({ kind: "share", grantee: "bob", scope: "all" }),
    }],
    ["POST assist grant", "/grants", {
      method: "POST", headers: auth,
      body: JSON.stringify({ kind: "assist", grantee: "ai", scope: "all" }),
    }],
    ["POST connector_plaintext grant", "/grants", {
      method: "POST", headers: auth,
      body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion", scope: [sealedRec.id] }),
    }],
    ["DELETE grant", "/grants/g-1", { method: "DELETE", headers: auth }],
    ["POST search", "/search", {
      method: "POST", headers: auth,
      body: JSON.stringify({ query: "secret" }),
    }],
    ["GET with x-grantee", `/records/${sealedRec.id}`, {
      method: "GET", headers: { ...auth, "x-grantee": "bob" },
    }],
    ["POST notion sync with plaintext flag", "/api/sync/notion", {
      method: "POST", headers: auth,
      body: JSON.stringify({ token: "ntn_ok", database_id: "db-1", plaintext: true }),
    }],
    ["POST edgeever sync with plaintext flag", "/api/sync/edgeever", {
      method: "POST", headers: auth,
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok", plaintext: true }),
    }],
  ];

  for (const [label, path, init] of forbiddenRequests) {
    const res = await workerReq(path, init, env);
    assert.equal(res.status, 403, `${label}: expected 403`);
    const body = await res.json();
    assert.equal(body.code, "provider_mode_mismatch", label);
    assert.equal(body.provider_mode, "sealed", label);
    assert.equal(body.required_mode, "connected", label);
    assert.equal(body.redirect_url, "https://connected.itnory.allenlabs.org", label);
    assert.match(body.error, /connected\.itnory\.allenlabs\.org/, label);
  }

  // If a plaintext (assist) record exists in DB, both connector sync routes reject with 403
  // and make zero upstream calls.
  const driver = d1Driver(DB);
  const unified = await new Provider(driver).init();
  await unified.createGrant("alice", { kind: "assist", grantee: "ai" });
  const assistRec = await unified.add("alice", {
    profile: "assist", content: "plaintext", provenance: { source: "seed" },
  });
  await unified.createGrant("alice", {
    kind: "connector_plaintext", grantee: "notion", scope: [assistRec.id],
  });
  await unified.createGrant("alice", {
    kind: "connector_plaintext", grantee: "edgeever", scope: [assistRec.id],
  });

  const beforeCalls = upstreamCalls;
  for (const [path, body] of [
    ["/api/sync/notion", { token: "ntn_ok", database_id: "db-1", record_ids: [assistRec.id] }],
    ["/api/sync/edgeever", { base_url: "https://ee.example.test", token: "ee-tok", record_ids: [assistRec.id] }],
  ]) {
    const res = await workerReq(path, {
      method: "POST",
      headers: auth,
      body: JSON.stringify(body),
    }, env);
    assert.equal(res.status, 403, path);
    const data = await res.json();
    assert.equal(data.redirect_url, "https://connected.itnory.allenlabs.org");
  }
  assert.equal(upstreamCalls, beforeCalls, "blocked plaintext sync must not call upstream");
});

test("Worker in PROVIDER_MODE=connected enforces segregation across REST and connector sync routes", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const auth = { authorization: "Bearer alice", "content-type": "application/json" };

  let upstreamCalls = 0;
  const mockFetch = async () => {
    upstreamCalls++;
    return Response.json({ id: `remote-${upstreamCalls}` }, { status: 201 });
  };
  const env = { DB, PROVIDER_MODE: "connected", fetch: mockFetch };

  // /health reports mode
  assert.deepEqual(await (await workerReq("/health", {}, env)).json(), {
    status: "ok",
    mode: "connected",
  });

  // Connected operations succeed
  assert.equal((await workerReq("/grants", {
    method: "POST", headers: auth,
    body: JSON.stringify({ kind: "assist", grantee: "ai", scope: "all" }),
  }, env)).status, 201);

  const assistRes = await workerReq("/records", {
    method: "POST", headers: auth,
    body: JSON.stringify({ profile: "assist", content: "coffee preference", provenance: { source: "app" } }),
  }, env);
  assert.equal(assistRes.status, 201);
  const assistRec = await assistRes.json();

  const shareRes = await workerReq("/records", {
    method: "POST", headers: auth,
    body: JSON.stringify({ profile: "share", ciphertext: "share-blob", provenance: { source: "app" } }),
  }, env);
  assert.equal(shareRes.status, 201);
  const shareRec = await shareRes.json();

  assert.equal((await workerReq("/grants", {
    method: "POST", headers: auth,
    body: JSON.stringify({ kind: "share", grantee: "bob", scope: [shareRec.id] }),
  }, env)).status, 201);

  const bobRead = await workerReq(`/records/${shareRec.id}`, {
    method: "GET",
    headers: { authorization: "Bearer bob", "x-grantee": "bob" },
  }, env);
  assert.equal(bobRead.status, 200);
  assert.equal((await bobRead.json()).ciphertext, "share-blob");

  const searchRes = await workerReq("/search", {
    method: "POST", headers: auth,
    body: JSON.stringify({ query: "coffee" }),
  }, env);
  assert.equal(searchRes.status, 200);
  assert.equal((await searchRes.json()).length, 1);

  // Connector plaintext grants and syncs succeed in connected mode
  assert.equal((await workerReq("/grants", {
    method: "POST", headers: auth,
    body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion", scope: [assistRec.id] }),
  }, env)).status, 201);
  assert.equal((await workerReq("/grants", {
    method: "POST", headers: auth,
    body: JSON.stringify({ kind: "connector_plaintext", grantee: "edgeever", scope: [assistRec.id] }),
  }, env)).status, 201);

  const notionSync = await workerReq("/api/sync/notion", {
    method: "POST", headers: auth,
    body: JSON.stringify({ token: "ntn_ok", database_id: "db-1", record_ids: [assistRec.id] }),
  }, env);
  assert.equal(notionSync.status, 200);
  assert.equal((await notionSync.json()).pushed, 1);

  const eeSync = await workerReq("/api/sync/edgeever", {
    method: "POST", headers: auth,
    body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok", record_ids: [assistRec.id] }),
  }, env);
  assert.equal(eeSync.status, 200);
  assert.equal((await eeSync.json()).pushed, 1);
  assert.equal(upstreamCalls, 2);

  // Sealed operations return 403 + sealed.itnory.allenlabs.org
  for (const [label, path, init] of [
    ["POST explicit sealed record", "/records", {
      method: "POST", headers: auth,
      body: JSON.stringify({ profile: "sealed", ciphertext: "enc", provenance: { source: "app" } }),
    }],
    ["POST default sealed record", "/records", {
      method: "POST", headers: auth,
      body: JSON.stringify({ ciphertext: "enc", provenance: { source: "app" } }),
    }],
    ["POST import with sealed record", "/import", {
      method: "POST", headers: auth,
      body: JSON.stringify({
        spec_version: "0.1",
        records: [{
          id: "s-import", owner: "alice", profile: "sealed", content: null, ciphertext: "c",
          type: "fact", provenance: { source: "t" }, derived_from: [], supersedes: null,
          status: "active", created_at: new Date().toISOString(),
        }],
        grants: [],
        loss_report: [],
      }),
    }],
  ]) {
    const res = await workerReq(path, init, env);
    assert.equal(res.status, 403, label);
    const body = await res.json();
    assert.equal(body.code, "provider_mode_mismatch", label);
    assert.equal(body.provider_mode, "connected", label);
    assert.equal(body.required_mode, "sealed", label);
    assert.equal(body.redirect_url, "https://sealed.itnory.allenlabs.org", label);
    assert.match(body.error, /sealed\.itnory\.allenlabs\.org/, label);
  }

  // Syncing a seeded sealed record in connected mode returns 403 with zero upstream calls
  const unified = await new Provider(d1Driver(DB)).init();
  const sealedRec = await unified.add("alice", {
    profile: "sealed", ciphertext: "sealed-only", provenance: { source: "seed" },
  });
  const beforeCalls = upstreamCalls;
  for (const [path, body] of [
    ["/api/sync/notion", { token: "ntn_ok", database_id: "db-1", record_ids: [sealedRec.id] }],
    ["/api/sync/edgeever", { base_url: "https://ee.example.test", token: "ee-tok", record_ids: [sealedRec.id] }],
  ]) {
    const res = await workerReq(path, {
      method: "POST", headers: auth,
      body: JSON.stringify(body),
    }, env);
    assert.equal(res.status, 403, path);
    const data = await res.json();
    assert.equal(data.redirect_url, "https://sealed.itnory.allenlabs.org");
  }
  assert.equal(upstreamCalls, beforeCalls);
});

test("Worker fails closed with 500 when PROVIDER_MODE is misconfigured", async () => {
  const env = { PROVIDER_MODE: "unknown-mode" };
  for (const path of ["/", "/health", "/records"]) {
    const res = await workerReq(path, {}, env);
    assert.equal(res.status, 500, path);
    const body = await res.json();
    assert.equal(body.code, "invalid_provider_mode");
  }
});

// =========================================================================
// 4. Node HTTP server (src/server.mjs) mode segregation
// =========================================================================

test("Node HTTP server enforces PROVIDER_MODE=sealed and PROVIDER_MODE=connected", async t => {
  const sealedServer = createAppServer({ env: { PROVIDER_MODE: "sealed" } });
  const connectedServer = createAppServer({ env: { PROVIDER_MODE: "connected" } });
  await Promise.all([
    new Promise(resolve => sealedServer.listen(0, "127.0.0.1", resolve)),
    new Promise(resolve => connectedServer.listen(0, "127.0.0.1", resolve)),
  ]);
  t.after(() => Promise.all([
    new Promise(resolve => { sealedServer.close(resolve); sealedServer.closeAllConnections(); }),
    new Promise(resolve => { connectedServer.close(resolve); connectedServer.closeAllConnections(); }),
  ]));

  const sealedBase = `http://127.0.0.1:${sealedServer.address().port}`;
  const connectedBase = `http://127.0.0.1:${connectedServer.address().port}`;
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };

  // Sealed server accepts sealed, rejects connected
  const sOk = await fetch(`${sealedBase}/records`, {
    method: "POST", headers,
    body: JSON.stringify({ profile: "sealed", ciphertext: "c1", provenance: { source: "node" } }),
  });
  assert.equal(sOk.status, 201);

  const sBadGrant = await fetch(`${sealedBase}/grants`, {
    method: "POST", headers,
    body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion", scope: ["r1"] }),
  });
  assert.equal(sBadGrant.status, 403);
  assert.equal((await sBadGrant.json()).redirect_url, "https://connected.itnory.allenlabs.org");

  const sBadSearch = await fetch(`${sealedBase}/search`, {
    method: "POST", headers,
    body: JSON.stringify({ query: "hello" }),
  });
  assert.equal(sBadSearch.status, 403);

  // Connected server accepts connected, rejects sealed
  const cGrant = await fetch(`${connectedBase}/grants`, {
    method: "POST", headers,
    body: JSON.stringify({ kind: "assist", grantee: "ai" }),
  });
  assert.equal(cGrant.status, 201);

  const cAssist = await fetch(`${connectedBase}/records`, {
    method: "POST", headers,
    body: JSON.stringify({ profile: "assist", content: "hello", provenance: { source: "node" } }),
  });
  assert.equal(cAssist.status, 201);

  const cBadSealed = await fetch(`${connectedBase}/records`, {
    method: "POST", headers,
    body: JSON.stringify({ profile: "sealed", ciphertext: "c1", provenance: { source: "node" } }),
  });
  assert.equal(cBadSealed.status, 403);
  assert.equal((await cBadSealed.json()).redirect_url, "https://sealed.itnory.allenlabs.org");
});

// =========================================================================
// 5. JWT audience verification includes PROVIDER_MODE (env.AUTH_AUDIENCE)
// =========================================================================

test("resolveExpectedAudience binds PROVIDER_MODE into AUTH_AUDIENCE and rejects conflicting configs", () => {
  // Unified mode preserves exact AUTH_AUDIENCE behavior
  assert.equal(resolveExpectedAudience({}), null);
  assert.equal(resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory" }), "ams-memory");

  // Base AUTH_AUDIENCE gets :mode appended
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider", PROVIDER_MODE: "sealed" }),
    "ams-memory-provider:sealed",
  );
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider", PROVIDER_MODE: "connected" }),
    "ams-memory-provider:connected",
  );

  // Already mode-qualified audiences are preserved without duplication
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider:sealed", PROVIDER_MODE: "sealed" }),
    "ams-memory-provider:sealed",
  );
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "https://sealed.itnory.allenlabs.org", PROVIDER_MODE: "sealed" }),
    "https://sealed.itnory.allenlabs.org",
  );
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "https://connected.itnory.allenlabs.org", PROVIDER_MODE: "connected" }),
    "https://connected.itnory.allenlabs.org",
  );

  // Unset AUTH_AUDIENCE with active PROVIDER_MODE still binds a mode-scoped default
  assert.equal(resolveExpectedAudience({ PROVIDER_MODE: "sealed" }), "itnory:sealed");
  assert.equal(resolveExpectedAudience({ PROVIDER_MODE: "connected" }), "itnory:connected");
  assert.equal(resolveExpectedAudience({ PROVIDER_MODE: "portal" }), "itnory:portal");
  assert.equal(
    resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider", PROVIDER_MODE: "portal" }),
    "ams-memory-provider:portal",
  );

  // Conflicting AUTH_AUDIENCE vs PROVIDER_MODE fails closed
  assert.throws(
    () => resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider:connected", PROVIDER_MODE: "sealed" }),
    err => err instanceof AuthError && err.status === 503,
  );
  assert.throws(
    () => resolveExpectedAudience({ AUTH_AUDIENCE: "https://sealed.itnory.allenlabs.org", PROVIDER_MODE: "connected" }),
    err => err instanceof AuthError && err.status === 503,
  );
  assert.throws(
    () => resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider:sealed", PROVIDER_MODE: "portal" }),
    err => err instanceof AuthError && err.status === 503,
  );
  assert.throws(
    () => resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider:connected", PROVIDER_MODE: "portal" }),
    err => err instanceof AuthError && err.status === 503,
  );
  assert.throws(
    () => resolveExpectedAudience({ AUTH_AUDIENCE: "ams-memory-provider:portal", PROVIDER_MODE: "sealed" }),
    err => err instanceof AuthError && err.status === 503,
  );
});

test("JWT verification enforces mode-bound audience and blocks cross-mode token replay", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const now = 1_800_000_000_000;
  const exp = Math.floor(now / 1000) + 300;
  const key = await generateSigningKey("mode-jwt-k1");
  const jwksFetch = makeJwksFetch([key.publicJwk]);

  const sealedToken = await key.sign({ sub: "alice", aud: "ams-memory-provider:sealed", exp });
  const connectedToken = await key.sign({ sub: "alice", aud: "ams-memory-provider:connected", exp });
  const modeLessToken = await key.sign({ sub: "alice", aud: "ams-memory-provider", exp });
  const urlSealedToken = await key.sign({ sub: "alice", aud: "https://sealed.itnory.allenlabs.org", exp });
  const defaultSealedToken = await key.sign({ sub: "alice", aud: "itnory:sealed", exp });

  const sealedEnv = {
    DB,
    PROVIDER_MODE: "sealed",
    AUTH_JWKS_URL: JWKS_URL,
    AUTH_AUDIENCE: "ams-memory-provider",
    fetch: jwksFetch,
    now: () => now,
  };
  const connectedEnv = {
    DB,
    PROVIDER_MODE: "connected",
    AUTH_JWKS_URL: JWKS_URL,
    AUTH_AUDIENCE: "ams-memory-provider",
    fetch: jwksFetch,
    now: () => now,
  };

  // Sealed token accepted on sealed worker, rejected (401) on connected worker
  const sealedOk = await workerReq("/records", {
    method: "POST",
    headers: { authorization: `Bearer ${sealedToken}`, "content-type": "application/json" },
    body: JSON.stringify({ profile: "sealed", ciphertext: "enc", provenance: { source: "jwt" } }),
  }, sealedEnv);
  assert.equal(sealedOk.status, 201);

  const replayToConnected = await workerReq("/records", {
    method: "POST",
    headers: { authorization: `Bearer ${sealedToken}`, "content-type": "application/json" },
    body: JSON.stringify({ profile: "share", ciphertext: "enc", provenance: { source: "jwt" } }),
  }, connectedEnv);
  assert.equal(replayToConnected.status, 401);

  // Connected token accepted on connected worker, rejected (401) on sealed worker
  const connectedOk = await workerReq("/records", {
    method: "POST",
    headers: { authorization: `Bearer ${connectedToken}`, "content-type": "application/json" },
    body: JSON.stringify({ profile: "share", ciphertext: "enc", provenance: { source: "jwt" } }),
  }, connectedEnv);
  assert.equal(connectedOk.status, 201);

  const replayToSealed = await workerReq("/records", {
    method: "POST",
    headers: { authorization: `Bearer ${connectedToken}`, "content-type": "application/json" },
    body: JSON.stringify({ profile: "sealed", ciphertext: "enc", provenance: { source: "jwt" } }),
  }, sealedEnv);
  assert.equal(replayToSealed.status, 401);

  // Mode-less token rejected on BOTH sealed and connected providers
  for (const env of [sealedEnv, connectedEnv]) {
    const authRes = await authenticateRequest(
      new Request("https://example.org/records", {
        headers: { authorization: `Bearer ${modeLessToken}` },
      }),
      env,
      { now },
    );
    assert.equal(authRes.ok, false);
    assert.equal(authRes.status, 401);
  }

  // URL-qualified AUTH_AUDIENCE works when matching mode
  const urlAuth = await authenticateRequest(
    new Request("https://example.org/records", {
      headers: { authorization: `Bearer ${urlSealedToken}` },
    }),
    {
      PROVIDER_MODE: "sealed",
      AUTH_JWKS_URL: JWKS_URL,
      AUTH_AUDIENCE: "https://sealed.itnory.allenlabs.org",
      fetch: jwksFetch,
    },
    { now },
  );
  assert.equal(urlAuth.ok, true);
  assert.equal(urlAuth.owner, "alice");

  // Unset AUTH_AUDIENCE with PROVIDER_MODE=sealed requires itnory:sealed
  const defaultOk = await authenticateRequest(
    new Request("https://example.org/records", {
      headers: { authorization: `Bearer ${defaultSealedToken}` },
    }),
    { PROVIDER_MODE: "sealed", AUTH_JWKS_URL: JWKS_URL, fetch: jwksFetch },
    { now },
  );
  assert.equal(defaultOk.ok, true);
  const defaultWrong = await authenticateRequest(
    new Request("https://example.org/records", {
      headers: { authorization: `Bearer ${connectedToken}` },
    }),
    { PROVIDER_MODE: "sealed", AUTH_JWKS_URL: JWKS_URL, fetch: jwksFetch },
    { now },
  );
  assert.equal(defaultWrong.ok, false);
  assert.equal(defaultWrong.status, 401);

  // Conflicting AUTH_AUDIENCE returns 503 fail-closed
  const conflict = await authenticateRequest(
    new Request("https://example.org/records", {
      headers: { authorization: `Bearer ${connectedToken}` },
    }),
    {
      PROVIDER_MODE: "sealed",
      AUTH_JWKS_URL: JWKS_URL,
      AUTH_AUDIENCE: "ams-memory-provider:connected",
      fetch: jwksFetch,
    },
    { now },
  );
  assert.equal(conflict.ok, false);
  assert.equal(conflict.status, 503);

  // Direct verifyJwt with providerMode option also enforces mode-scoped audience
  const verified = await verifyJwt(sealedToken, {
    jwksUrl: JWKS_URL,
    audience: "ams-memory-provider",
    providerMode: "sealed",
    fetch: jwksFetch,
    now,
  });
  assert.equal(verified.owner, "alice");
  await assert.rejects(
    verifyJwt(sealedToken, {
      jwksUrl: JWKS_URL,
      audience: "ams-memory-provider",
      providerMode: "connected",
      fetch: jwksFetch,
      now,
    }),
    AuthError,
  );
});

// =========================================================================
// 6. Landing page: current mode indicator & link to other mode (KO / EN)
// =========================================================================

test("landing page displays current mode and links to the other mode in KO and EN", async () => {
  // Sealed mode: shows Sealed as current mode, links to connected mode, and has back-to-main-portal link
  for (const [lang, expected] of [
    ["ko", [
      'data-mode="sealed"',
      "현재 모드: Sealed",
      "Sealed 프로파일 연산만 허용해요",
      'href="https://connected.itnory.allenlabs.org"',
      "Connected 모드로 이동",
      "connected.itnory.allenlabs.org",
      'id="portal-home-link"',
      'href="https://itnory.allenlabs.org"',
      "메인으로 돌아가기",
      "itnory.allenlabs.org",
    ]],
    ["en", [
      'data-mode="sealed"',
      "Current mode: Sealed",
      "accepts Sealed profile operations only",
      'href="https://connected.itnory.allenlabs.org"',
      "Switch to Connected mode",
      "connected.itnory.allenlabs.org",
      'id="portal-home-link"',
      'href="https://itnory.allenlabs.org"',
      "Back to main portal",
      "itnory.allenlabs.org",
    ]],
  ]) {
    const res = await workerReq(`/?lang=${lang}`, {}, { PROVIDER_MODE: "sealed" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-language"), lang);
    const html = await res.text();
    for (const term of expected) {
      assert.ok(html.includes(term), `sealed/${lang}: missing ${term}`);
    }
    assert.ok(!html.includes('href="https://sealed.itnory.allenlabs.org"'), `sealed/${lang}: should link to connected, not sealed`);
  }

  // Connected mode: shows Connected as current mode, links to sealed mode, and has back-to-main-portal link
  for (const [lang, expected] of [
    ["ko", [
      'data-mode="connected"',
      "현재 모드: Connected",
      "Share · Assist · 커넥터 평문 연산만 허용해요",
      'href="https://sealed.itnory.allenlabs.org"',
      "Sealed 모드로 이동",
      "sealed.itnory.allenlabs.org",
      'id="portal-home-link"',
      'href="https://itnory.allenlabs.org"',
      "메인으로 돌아가기",
      "itnory.allenlabs.org",
    ]],
    ["en", [
      'data-mode="connected"',
      "Current mode: Connected",
      "Handles Share, Assist, and connector plaintext operations only",
      'href="https://sealed.itnory.allenlabs.org"',
      "Switch to Sealed mode",
      "sealed.itnory.allenlabs.org",
      'id="portal-home-link"',
      'href="https://itnory.allenlabs.org"',
      "Back to main portal",
      "itnory.allenlabs.org",
    ]],
  ]) {
    const res = await workerReq(`/?lang=${lang}`, {}, { PROVIDER_MODE: "connected" });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-language"), lang);
    const html = await res.text();
    for (const term of expected) {
      assert.ok(html.includes(term), `connected/${lang}: missing ${term}`);
    }
    assert.ok(!html.includes('href="https://connected.itnory.allenlabs.org"'), `connected/${lang}: should link to sealed, not connected`);
  }

  // Custom PORTAL_PROVIDER_URL override appears in sealed/connected back-to-main link
  for (const mode of ["sealed", "connected"]) {
    const res = await workerReq("/?lang=en", {}, {
      PROVIDER_MODE: mode,
      PORTAL_PROVIDER_URL: "https://portal.custom.test/",
    });
    const html = await res.text();
    assert.ok(html.includes('href="https://portal.custom.test"'), `${mode}: custom portal URL missing`);
    assert.ok(html.includes("portal.custom.test"), `${mode}: custom portal host missing`);
  }

  // Unified mode (unset): shows both mode links in KO and EN
  for (const [lang, label] of [
    ["ko", "현재 모드: Sealed + Connected"],
    ["en", "Current mode: Sealed + Connected"],
  ]) {
    const res = await workerReq(`/?lang=${lang}`, {}, {});
    const html = await res.text();
    assert.ok(html.includes('data-mode="all"'));
    assert.ok(html.includes(label));
    assert.ok(html.includes('href="https://sealed.itnory.allenlabs.org"'));
    assert.ok(html.includes('href="https://connected.itnory.allenlabs.org"'));
  }
});

// =========================================================================
// 7. Main portal mode (PROVIDER_MODE=portal)
// =========================================================================

test("Provider(mode=portal) rejects all data operations with 403 and mode selection guidance", async () => {
  const p = await new Provider(undefined, { mode: "portal" }).init();

  const assertPortalBlocked = async (fn, label) => {
    await assert.rejects(
      fn,
      err => {
        assert.ok(err instanceof ProviderModeError, label);
        assert.equal(err.status, 403, label);
        assert.equal(err.code, "portal_mode_required", label);
        assert.equal(err.providerMode, "portal", label);
        const json = err.toJSON();
        assert.equal(json.code, "portal_mode_required", label);
        assert.equal(json.provider_mode, "portal", label);
        assert.equal(json.portal_url, "https://itnory.allenlabs.org", label);
        assert.equal(json.modes.sealed.url, "https://sealed.itnory.allenlabs.org", label);
        assert.equal(json.modes.connected.url, "https://connected.itnory.allenlabs.org", label);
        assert.match(json.error, /sealed\.itnory\.allenlabs\.org/, label);
        assert.match(json.error, /connected\.itnory\.allenlabs\.org/, label);
        return true;
      },
      label,
    );
  };

  await assertPortalBlocked(
    () => p.add("alice", { profile: "sealed", ciphertext: "enc", provenance: { source: "t" } }),
    "add",
  );
  await assertPortalBlocked(() => p.get("alice", "r1"), "get");
  await assertPortalBlocked(() => p.list("alice"), "list");
  await assertPortalBlocked(() => p.update("alice", "r1", { ciphertext: "enc2" }), "update");
  await assertPortalBlocked(() => p.forget("alice", "r1"), "forget");
  await assertPortalBlocked(() => p.search("alice", "hello"), "search");
  await assertPortalBlocked(() => p.explain("alice", "r1"), "explain");
  await assertPortalBlocked(() => p.createGrant("alice", { kind: "assist", grantee: "ai" }), "createGrant");
  await assertPortalBlocked(() => p.revokeGrant("alice", "g1"), "revokeGrant");
  await assertPortalBlocked(() => p.exportAll("alice"), "exportAll");
  await assertPortalBlocked(
    () => p.importAll("alice", { spec_version: "0.1", records: [], grants: [], loss_report: [] }),
    "importAll",
  );
});

test("Worker in PROVIDER_MODE=portal serves landing/health/waitlist and rejects all data APIs with 403", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);

  let upstreamCalls = 0;
  const mockFetch = async () => {
    upstreamCalls++;
    return Response.json({ ok: true });
  };
  const env = { DB, PROVIDER_MODE: "portal", fetch: mockFetch };

  // /health reports portal mode
  assert.deepEqual(await (await workerReq("/health", {}, env)).json(), {
    status: "ok",
    mode: "portal",
  });

  // Waitlist signup continues working in portal mode
  const wlRes = await workerReq("/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: "portal-user@example.org" }),
  }, env);
  assert.equal(wlRes.status, 200);
  assert.deepEqual(await wlRes.json(), { ok: true });
  const rows = db.prepare("SELECT email FROM itnory_waitlist").all();
  assert.deepEqual(rows.map(r => r.email), ["portal-user@example.org"]);

  const auth = { authorization: "Bearer alice", "content-type": "application/json" };
  const blockedRequests = [
    ["POST /records (with auth)", "/records", {
      method: "POST", headers: auth,
      body: JSON.stringify({ profile: "sealed", ciphertext: "enc", provenance: { source: "app" } }),
    }],
    ["POST /records (without auth)", "/records", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ profile: "sealed", ciphertext: "enc", provenance: { source: "app" } }),
    }],
    ["GET /records", "/records", { method: "GET", headers: auth }],
    ["GET /records/:id", "/records/r-1", { method: "GET", headers: auth }],
    ["GET /records/:id/explain", "/records/r-1/explain", { method: "GET", headers: auth }],
    ["DELETE /records/:id", "/records/r-1", { method: "DELETE", headers: auth }],
    ["POST /search", "/search", { method: "POST", headers: auth, body: JSON.stringify({ query: "hi" }) }],
    ["POST /grants", "/grants", {
      method: "POST", headers: auth,
      body: JSON.stringify({ kind: "assist", grantee: "ai", scope: "all" }),
    }],
    ["DELETE /grants/:id", "/grants/g-1", { method: "DELETE", headers: auth }],
    ["POST /import", "/import", {
      method: "POST", headers: auth,
      body: JSON.stringify({ spec_version: "0.1", records: [], grants: [], loss_report: [] }),
    }],
    ["GET /export", "/export", { method: "GET", headers: auth }],
    ["POST /api/sync/notion", "/api/sync/notion", {
      method: "POST", headers: auth,
      body: JSON.stringify({ token: "ntn_ok", database_id: "db-1" }),
    }],
    ["POST /api/sync/edgeever", "/api/sync/edgeever", {
      method: "POST", headers: auth,
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok" }),
    }],
    ["POST /api/connect/notion/test", "/api/connect/notion/test", {
      method: "POST", headers: auth,
      body: JSON.stringify({ token: "ntn_ok" }),
    }],
    ["POST /api/connect/edgeever/test (public relay)", "/api/connect/edgeever/test", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok" }),
    }],
  ];

  for (const [label, path, init] of blockedRequests) {
    const res = await workerReq(path, init, env);
    assert.equal(res.status, 403, `${label}: expected 403`);
    assert.equal(res.headers.get("cache-control"), "no-store", label);
    const body = await res.json();
    assert.equal(body.code, "portal_mode_required", label);
    assert.equal(body.provider_mode, "portal", label);
    assert.equal(body.portal_url, "https://itnory.allenlabs.org", label);
    assert.equal(body.modes.sealed.url, "https://sealed.itnory.allenlabs.org", label);
    assert.equal(body.modes.connected.url, "https://connected.itnory.allenlabs.org", label);
    assert.match(body.error, /portal mode/i, label);
    assert.match(body.error, /sealed\.itnory\.allenlabs\.org/, label);
    assert.match(body.error, /connected\.itnory\.allenlabs\.org/, label);
  }

  // Zero upstream calls made for connector routes in portal mode
  assert.equal(upstreamCalls, 0);

  // Unknown non-data routes return 404
  const notFound = await workerReq("/nonexistent", { method: "GET" }, env);
  assert.equal(notFound.status, 404);

  // Direct handleConnectRoutes also returns 403 in portal mode without calling upstream
  for (const path of ["/api/connect/edgeever/test", "/api/sync/edgeever"]) {
    const directRes = await handleConnectRoutes(
      new Request(`https://example.org${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok" }),
      }),
      env,
      { owner: "alice", makeDriver: () => d1Driver(DB), fetch: mockFetch },
    );
    assert.equal(directRes.status, 403, `direct ${path}`);
    assert.equal((await directRes.json()).code, "portal_mode_required");
  }
  assert.equal(upstreamCalls, 0);
});

test("Node HTTP server in PROVIDER_MODE=portal rejects data APIs with 403 and mode selection guidance", async t => {
  const portalServer = createAppServer({ env: { PROVIDER_MODE: "portal" } });
  await new Promise(resolve => portalServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    portalServer.close(resolve);
    portalServer.closeAllConnections();
  }));

  const base = `http://127.0.0.1:${portalServer.address().port}`;
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };

  for (const [label, path, init] of [
    ["POST /records", "/records", {
      method: "POST", headers,
      body: JSON.stringify({ profile: "sealed", ciphertext: "c1", provenance: { source: "node" } }),
    }],
    ["GET /records", "/records", { method: "GET", headers }],
    ["GET /records/:id", "/records/r-1", { method: "GET", headers }],
    ["GET /records/:id/explain", "/records/r-1/explain", { method: "GET", headers }],
    ["DELETE /records/:id", "/records/r-1", { method: "DELETE", headers }],
    ["POST /search", "/search", { method: "POST", headers, body: JSON.stringify({ query: "hi" }) }],
    ["POST /grants", "/grants", { method: "POST", headers, body: JSON.stringify({ kind: "assist", grantee: "ai" }) }],
    ["DELETE /grants/:id", "/grants/g-1", { method: "DELETE", headers }],
    ["GET /explain/:id", "/explain/r-1", { method: "GET", headers }],
    ["GET /export", "/export", { method: "GET", headers }],
    ["POST /import", "/import", {
      method: "POST", headers,
      body: JSON.stringify({ spec_version: "0.1", records: [], grants: [], loss_report: [] }),
    }],
  ]) {
    const res = await fetch(`${base}${path}`, init);
    assert.equal(res.status, 403, label);
    const body = await res.json();
    assert.equal(body.code, "portal_mode_required", label);
    assert.equal(body.provider_mode, "portal", label);
    assert.equal(body.modes.sealed.url, "https://sealed.itnory.allenlabs.org", label);
    assert.equal(body.modes.connected.url, "https://connected.itnory.allenlabs.org", label);
  }

  const nf = await fetch(`${base}/unknown`, { method: "GET" });
  assert.equal(nf.status, 404);
});

test("Portal landing renders Sealed/Connected selection page with guarantee scope, subdomain links, and waitlist form in KO and EN", async () => {
  for (const [path, acceptLang, lang, expected] of [
    ["/?lang=ko", "", "ko", [
      '<html lang="ko">',
      'data-mode="portal"',
      "메인 포털",
      'id="mode-card-sealed"',
      'id="mode-card-connected"',
      "암호문 전용",
      "공유 · Assist · 커넥터",
      "보장 범위",
      "내 기기에서 암호화해요",
      "Itnory 운영자도 내용을 읽을 수 없어요",
      "Itnory Provider(서버·DB·운영자)는 평문이나 복호화 키를 절대 보지 못해요",
      "Notion, EdgeEver, Obsidian",
      "명시적으로 발급한 grant",
      'id="portal-sealed-link"',
      'href="https://sealed.itnory.allenlabs.org"',
      "Sealed 모드로 이동 (sealed.itnory.allenlabs.org)",
      'id="portal-connected-link"',
      'href="https://connected.itnory.allenlabs.org"',
      "Connected 모드로 이동 (connected.itnory.allenlabs.org)",
      'id="waitlist-form"',
      'action="/api/waitlist"',
      "대기 명단에 등록하기",
      "베타 기간에는 두 요금제 모두 무료예요",
      'href="?lang=ko"',
      'href="?lang=en"',
      'aria-current="true">KO</a>',
    ]],
    ["/?lang=en", "", "en", [
      '<html lang="en">',
      'data-mode="portal"',
      "Main portal",
      'id="mode-card-sealed"',
      'id="mode-card-connected"',
      "Ciphertext only",
      "Share · Assist · Connectors",
      "Guarantee scope",
      "Your device encrypts each memory",
      "even our operators can’t read it",
      "never sees plaintext or decryption keys",
      "Notion, EdgeEver, or Obsidian",
      "explicit user grants with exposure logging",
      'id="portal-sealed-link"',
      'href="https://sealed.itnory.allenlabs.org"',
      "Open Sealed mode (sealed.itnory.allenlabs.org)",
      'id="portal-connected-link"',
      'href="https://connected.itnory.allenlabs.org"',
      "Open Connected mode (connected.itnory.allenlabs.org)",
      'id="waitlist-form"',
      'action="/api/waitlist"',
      "Join the waitlist",
      "Both plans are free during beta",
      'href="?lang=ko"',
      'href="?lang=en"',
      'aria-current="true">EN</a>',
    ]],
    ["/", "ko-KR,en;q=0.8", "ko", ['<html lang="ko">', 'data-mode="portal"', "보장 범위"]],
    ["/", "", "en", ['<html lang="en">', 'data-mode="portal"', "Guarantee scope"]],
  ]) {
    const res = await workerReq(
      path,
      acceptLang ? { headers: { "Accept-Language": acceptLang } } : {},
      { PROVIDER_MODE: "portal" },
    );
    assert.equal(res.status, 200, `${path} (${lang})`);
    assert.match(res.headers.get("content-type"), /text\/html/);
    assert.equal(res.headers.get("content-language"), lang);
    assert.equal(res.headers.get("vary"), "Accept-Language");
    const html = await res.text();
    for (const term of expected) {
      assert.ok(html.includes(term), `portal/${lang}: missing ${term}`);
    }
    // Portal page must not embed connector data sync forms
    assert.ok(!html.includes('id="notion-form"'), `portal/${lang}: should not include notion form`);
    assert.ok(!html.includes('id="edgeever-form"'), `portal/${lang}: should not include edgeever form`);
  }

  // Portal waitlist inline script works in both KO and EN
  for (const [lang, expectedSuccess, expectedInvalid] of [
    ["ko", "대기 명단에 등록됐어요", "이메일 주소를 확인해 주세요"],
    ["en", "You’re on the waitlist", "Please check your email address"],
  ]) {
    const html = await (await workerReq(`/?lang=${lang}`, {}, { PROVIDER_MODE: "portal" })).text();
    const match = /<script>([\s\S]*?)<\/script>/.exec(html);
    assert.ok(match, `portal/${lang}: missing waitlist script`);

    const listeners = new Map();
    let resetCalled = false;
    const button = { disabled: false };
    const form = {
      action: "/api/waitlist",
      querySelector: () => button,
      addEventListener: (type, fn) => listeners.set(type, fn),
      reset: () => { resetCalled = true; },
    };
    const output = { textContent: "" };
    let nextStatus = 200;
    const calls = [];
    const context = vm.createContext({
      document: {
        getElementById: id => (id === "waitlist-form" ? form : id === "waitlist-output" ? output : null),
      },
      FormData: class { constructor() {} },
      fetch: async (url, init) => {
        calls.push({ url, method: init.method });
        return { ok: nextStatus >= 200 && nextStatus < 300, status: nextStatus };
      },
    });
    vm.runInContext(match[1], context);

    const onSubmit = listeners.get("submit");
    assert.equal(typeof onSubmit, "function");

    await onSubmit({ preventDefault() {} });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/waitlist");
    assert.equal(calls[0].method, "POST");
    assert.equal(resetCalled, true);
    assert.equal(button.disabled, false);
    assert.ok(output.textContent.includes(expectedSuccess), `portal/${lang}: expected success text`);

    nextStatus = 400;
    await onSubmit({ preventDefault() {} });
    assert.ok(output.textContent.includes(expectedInvalid), `portal/${lang}: expected invalid text`);
  }
});
