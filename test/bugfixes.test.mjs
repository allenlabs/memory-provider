import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../deploy/cloudflare/worker.mjs";
import { createAppServer } from "../src/server.mjs";
import { Provider } from "../src/store.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";
import { sqliteDriver } from "../src/drivers/sqlite.mjs";
import { ProviderModeError } from "../src/mode.mjs";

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

function workerReq(path, init = {}, env = {}) {
  return worker.fetch(new Request(`https://example.org${path}`, init), env);
}

async function startNodeServer(t, opts = {}) {
  const srv = createAppServer(opts);
  await new Promise(resolve => srv.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    srv.close(resolve);
    srv.closeAllConnections();
  }));
  return `http://127.0.0.1:${srv.address().port}`;
}

// =========================================================================
// Bug 1: Connected search handles object (and mixed) content without crashing
// =========================================================================

test("Connected search matches object, array, nested, unicode, and string content without crashing", async () => {
  for (const driver of [undefined, sqliteDriver(":memory:")]) {
    const p = await new Provider(driver, { mode: "connected" }).init();
    await p.createGrant("alice", { kind: "assist", grantee: "ai", scope: "all" });

    const strRec = await p.add("alice", {
      profile: "assist",
      content: "Prefers dark mode in editor",
      provenance: { source: "chat" },
    });
    const objRec = await p.add("alice", {
      profile: "assist",
      content: {
        title: "Coffee Preference",
        details: { roast: "Dark Roast", origin: "Ethiopia" },
        tags: ["morning", "Espresso"],
        cupsPerDay: 3,
      },
      provenance: { source: "app" },
    });
    const koObjRec = await p.add("alice", {
      profile: "assist",
      content: { summary: "주간 회의록 정리", quote: 'say "hello"\nnext' },
      provenance: { source: "notes" },
    });
    const arrRec = await p.add("alice", {
      profile: "assist",
      content: ["alpha", { nestedItem: "GammaValue" }],
      provenance: { source: "list" },
    });
    // Share record has content: null and must be ignored without crashing
    await p.add("alice", {
      profile: "share",
      ciphertext: "opaque-share-blob",
      provenance: { source: "app" },
    });

    // Matches both string and object records for "dark"
    const darkHits = await p.search("alice", "DARK");
    assert.deepEqual(
      new Set(darkHits.map(r => r.id)),
      new Set([strRec.id, objRec.id]),
    );

    // Nested string value, array element, number value, and object key
    assert.deepEqual((await p.search("alice", "ethiopia")).map(r => r.id), [objRec.id]);
    assert.deepEqual((await p.search("alice", "espresso")).map(r => r.id), [objRec.id]);
    assert.deepEqual((await p.search("alice", "3")).map(r => r.id), [objRec.id]);
    assert.deepEqual((await p.search("alice", "cupsperday")).map(r => r.id), [objRec.id]);

    // Unicode and quotes/newlines inside object values
    assert.deepEqual((await p.search("alice", "회의록")).map(r => r.id), [koObjRec.id]);
    assert.deepEqual((await p.search("alice", 'say "hello"')).map(r => r.id), [koObjRec.id]);

    // Array content
    assert.deepEqual((await p.search("alice", "gammavalue")).map(r => r.id), [arrRec.id]);

    // Empty / non-matching queries
    assert.equal((await p.search("alice", "")).length, 4);
    assert.equal((await p.search("alice", "does-not-exist")).length, 0);

    // Export & import round-trips object content assist records
    const exported = await p.exportAll("alice");
    const p2 = await new Provider(undefined, { mode: "connected" }).init();
    const imported = await p2.importAll("alice", exported);
    assert.equal(imported.imported_records, 5);
    assert.deepEqual((await p2.get("alice", objRec.id)).content, objRec.content);
  }
});

test("Worker and Node server POST /search work with object content in Connected mode", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const workerEnv = { DB: d1(db), PROVIDER_MODE: "connected" };
  const base = await startNodeServer(t, { env: { PROVIDER_MODE: "connected" } });

  const auth = { authorization: "Bearer alice", "content-type": "application/json" };

  for (const [label, sendReq] of [
    ["worker", (path, init) => workerReq(path, init, workerEnv)],
    ["node", (path, init) => fetch(`${base}${path}`, init)],
  ]) {
    assert.equal((await sendReq("/grants", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ kind: "assist", grantee: "ai", scope: "all" }),
    })).status, 201, label);

    const created = await sendReq("/records", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        profile: "assist",
        content: { topic: "Architecture", items: ["Zero-Knowledge", "Sealed"] },
        provenance: { source: "direct-test" },
      }),
    });
    assert.equal(created.status, 201, label);
    const rec = await created.json();

    const searchRes = await sendReq("/search", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({ query: "zero-knowledge" }),
    });
    assert.equal(searchRes.status, 200, label);
    const hits = await searchRes.json();
    assert.equal(hits.length, 1, label);
    assert.equal(hits[0].id, rec.id, label);
    assert.deepEqual(hits[0].content, { topic: "Architecture", items: ["Zero-Knowledge", "Sealed"] });
  }
});

// =========================================================================
// Bug 2: Sealed mode allows listing own record envelopes (metadata only,
// content search still forbidden)
// =========================================================================

test("Provider(mode=sealed) lists own record envelopes without payload and still blocks content search", async () => {
  const p = await new Provider(undefined, { mode: "sealed" }).init();

  const r1 = await p.add("alice", {
    profile: "sealed",
    ciphertext: "secret-cipher-1",
    type: "fact",
    provenance: { source: "device-a" },
  });
  const r2 = await p.add("alice", {
    profile: "sealed",
    ciphertext: "secret-cipher-2",
    type: "preference",
    provenance: { source: "device-b" },
    derived_from: [r1.id],
  });
  const r3 = await p.add("alice", {
    profile: "sealed",
    ciphertext: "to-forget",
    provenance: { source: "device-a" },
  });
  await p.forget("alice", r3.id);

  // Another owner's record must never appear in Alice's list
  await p.add("bob", {
    profile: "sealed",
    ciphertext: "bob-secret",
    provenance: { source: "bob-device" },
  });

  // Update r1 so r1 becomes superseded and r1v2 is active
  const r1v2 = await p.update("alice", r1.id, { ciphertext: "secret-cipher-1-v2" });

  // Default list returns only Alice's active records, metadata only
  const active = await p.list("alice");
  assert.equal(active.length, 2);
  assert.deepEqual(new Set(active.map(e => e.id)), new Set([r1v2.id, r2.id]));

  const expectedKeys = [
    "created_at",
    "derived_from",
    "id",
    "owner",
    "profile",
    "provenance",
    "status",
    "supersedes",
    "type",
  ];
  for (const env of active) {
    assert.deepEqual(Object.keys(env).sort(), expectedKeys);
    assert.equal("ciphertext" in env, false);
    assert.equal("content" in env, false);
    assert.equal(env.owner, "alice");
    assert.equal(env.profile, "sealed");
    assert.equal(env.status, "active");
  }
  assert.ok(!JSON.stringify(active).includes("secret-cipher"));

  // Metadata filters: type, status, limit/offset
  const prefs = await p.list("alice", { type: "preference" });
  assert.deepEqual(prefs.map(e => e.id), [r2.id]);

  const superseded = await p.list("alice", { status: "superseded" });
  assert.deepEqual(superseded.map(e => e.id), [r1.id]);

  // status=all includes active + superseded, never forgotten
  const allNonForgotten = await p.list("alice", { status: "all" });
  assert.deepEqual(
    new Set(allNonForgotten.map(e => e.id)),
    new Set([r1.id, r1v2.id, r2.id]),
  );

  // Pagination
  const page = await p.list("alice", { limit: 1, offset: 1 });
  assert.equal(page.length, 1);

  // Content search remains strictly forbidden in Sealed mode
  await assert.rejects(
    () => p.search("alice", "secret"),
    err => err instanceof ProviderModeError && err.status === 403 && err.requiredMode === "connected",
  );
  await assert.rejects(
    () => p.list("alice", { query: "secret" }),
    err => err instanceof ProviderModeError && err.status === 403 && err.requiredMode === "connected",
  );
  await assert.rejects(
    () => p.list("alice", { q: "secret" }),
    err => err instanceof ProviderModeError && err.status === 403 && err.requiredMode === "connected",
  );
  await assert.rejects(
    () => p.list("alice", { profile: "assist" }),
    err => err instanceof ProviderModeError && err.status === 403 && err.requiredMode === "connected",
  );
});

test("Worker and Node server GET /records in Sealed mode returns metadata envelopes and forbids content search", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const workerEnv = { DB, PROVIDER_MODE: "sealed" };
  const base = await startNodeServer(t, { env: { PROVIDER_MODE: "sealed" } });

  const aliceAuth = { authorization: "Bearer alice", "content-type": "application/json" };
  const bobAuth = { authorization: "Bearer bob", "content-type": "application/json" };

  // Seed a cross-mode assist record in the Worker DB to ensure Sealed GET /records hides it
  const unified = await new Provider(d1Driver(DB)).init();
  await unified.createGrant("alice", { kind: "assist", grantee: "ai" });
  await unified.add("alice", {
    profile: "assist",
    content: "should-never-appear-in-sealed-list",
    provenance: { source: "seed" },
  });

  for (const [label, sendReq] of [
    ["worker", (path, init) => workerReq(path, init, workerEnv)],
    ["node", (path, init) => fetch(`${base}${path}`, init)],
  ]) {
    // Requires authentication
    assert.equal((await sendReq("/records", { method: "GET" })).status, 401, `${label} unauth`);

    const c1 = await (await sendReq("/records", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({
        profile: "sealed",
        ciphertext: "opaque-sealed-payload-1",
        type: "fact",
        provenance: { source: "client-1" },
      }),
    })).json();
    const c2 = await (await sendReq("/records", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({
        profile: "sealed",
        ciphertext: "opaque-sealed-payload-2",
        type: "note",
        provenance: { source: "client-2" },
      }),
    })).json();
    await sendReq("/records", {
      method: "POST",
      headers: bobAuth,
      body: JSON.stringify({
        profile: "sealed",
        ciphertext: "bob-opaque-payload",
        provenance: { source: "bob-client" },
      }),
    });

    // GET /records returns only Alice's sealed envelopes, with no ciphertext/content
    const listRes = await sendReq("/records", { method: "GET", headers: aliceAuth });
    assert.equal(listRes.status, 200, label);
    const list = await listRes.json();
    assert.equal(list.length, 2, label);
    assert.deepEqual(new Set(list.map(r => r.id)), new Set([c1.id, c2.id]), label);
    for (const item of list) {
      assert.equal(item.owner, "alice", label);
      assert.equal(item.profile, "sealed", label);
      assert.equal("ciphertext" in item, false, `${label}: ciphertext must be omitted`);
      assert.equal("content" in item, false, `${label}: content must be omitted`);
    }
    const serialized = JSON.stringify(list);
    assert.ok(!serialized.includes("opaque-sealed-payload"), label);
    assert.ok(!serialized.includes("should-never-appear"), label);
    assert.ok(!serialized.includes("bob-opaque"), label);

    // Metadata filter works via query string
    const filteredRes = await sendReq("/records?type=note", { method: "GET", headers: aliceAuth });
    assert.equal(filteredRes.status, 200, label);
    const filtered = await filteredRes.json();
    assert.deepEqual(filtered.map(r => r.id), [c2.id], label);

    // Deleting a record removes it from GET /records
    assert.equal((await sendReq(`/records/${c2.id}`, { method: "DELETE", headers: aliceAuth })).status, 200, label);
    const afterDelete = await (await sendReq("/records", { method: "GET", headers: aliceAuth })).json();
    assert.deepEqual(afterDelete.map(r => r.id), [c1.id], label);

    // Content search remains forbidden (403)
    const searchRes = await sendReq("/search", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({ query: "opaque" }),
    });
    assert.equal(searchRes.status, 403, `${label}: POST /search`);
    assert.equal((await searchRes.json()).required_mode, "connected", label);

    const queryListRes = await sendReq("/records?query=opaque", { method: "GET", headers: aliceAuth });
    assert.equal(queryListRes.status, 403, `${label}: GET /records?query=`);
    assert.equal((await queryListRes.json()).required_mode, "connected", label);
  }
});

// =========================================================================
// Bug 3: GET /records/:id/explain returns provenance chain + exposure history
// =========================================================================

test("Worker and Node server GET /records/:id/explain returns provenance chain and exposure history", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const workerEnv = { DB: d1(db), PROVIDER_MODE: "connected" };
  const base = await startNodeServer(t, { env: { PROVIDER_MODE: "connected" } });

  const aliceAuth = { authorization: "Bearer alice", "content-type": "application/json" };
  const bobAuth = { authorization: "Bearer bob", "content-type": "application/json" };

  for (const [label, sendReq] of [
    ["worker", (path, init) => workerReq(path, init, workerEnv)],
    ["node", (path, init) => fetch(`${base}${path}`, init)],
  ]) {
    // Requires authentication
    assert.equal((await sendReq("/records/r1/explain", { method: "GET" })).status, 401, `${label} unauth`);

    // Grant assist so we can create assist records and log assist-write exposures
    assert.equal((await sendReq("/grants", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({ kind: "assist", grantee: "ai", scope: "all" }),
    })).status, 201, label);

    // Create a provenance chain via derived_from: root -> derived
    const rootRec = await (await sendReq("/records", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({
        profile: "assist",
        content: { text: "Original memory" },
        provenance: { source: "user-input" },
      }),
    })).json();

    const derivedRec = await (await sendReq("/records", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({
        profile: "assist",
        content: { summary: "Derived summary" },
        provenance: { source: "summarizer" },
        derived_from: [rootRec.id],
      }),
    })).json();

    // Explain on derivedRec returns both records in provenance chain + assist-write exposure
    const explainRes = await sendReq(`/records/${derivedRec.id}/explain`, {
      method: "GET",
      headers: aliceAuth,
    });
    assert.equal(explainRes.status, 200, label);
    const exp = await explainRes.json();
    assert.deepEqual(exp.chain.map(c => c.id), [derivedRec.id, rootRec.id], label);
    assert.deepEqual(exp.chain[0].provenance, { source: "summarizer" }, label);
    assert.deepEqual(exp.chain[0].derived_from, [rootRec.id], label);
    assert.deepEqual(exp.chain[1].provenance, { source: "user-input" }, label);
    // Explain chain never leaks raw content/ciphertext
    assert.equal("content" in exp.chain[0], false, label);
    assert.equal("ciphertext" in exp.chain[0], false, label);
    // Exposure history includes assist-write tagged with derivedRec.id
    assert.equal(exp.exposures.length, 1, label);
    assert.equal(exp.exposures[0].kind, "assist-write", label);
    assert.equal(exp.exposures[0].record_id, derivedRec.id, label);
    assert.equal(exp.exposures[0].owner, "alice", label);

    // Share record + grantee read logs share-read exposure visible via GET /records/:id/explain
    const shareRec = await (await sendReq("/records", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({
        profile: "share",
        ciphertext: "re-encrypted-for-bob",
        provenance: { source: "share-ui" },
      }),
    })).json();
    assert.equal((await sendReq("/grants", {
      method: "POST",
      headers: aliceAuth,
      body: JSON.stringify({ kind: "share", grantee: "bob", scope: [shareRec.id] }),
    })).status, 201, label);
    assert.equal((await sendReq(`/records/${shareRec.id}`, {
      method: "GET",
      headers: { ...bobAuth, "x-grantee": "bob" },
    })).status, 200, label);

    const shareExplainRes = await sendReq(`/records/${shareRec.id}/explain`, {
      method: "GET",
      headers: aliceAuth,
    });
    assert.equal(shareExplainRes.status, 200, label);
    const shareExp = await shareExplainRes.json();
    assert.equal(shareExp.chain.length, 1, label);
    assert.equal(shareExp.chain[0].id, shareRec.id, label);
    assert.equal(shareExp.exposures.length, 1, label);
    assert.equal(shareExp.exposures[0].kind, "share-read", label);
    assert.equal(shareExp.exposures[0].grantee, "bob", label);
    assert.equal(shareExp.exposures[0].record_id, shareRec.id, label);

    // Cross-owner explain must NOT leak Alice's chain or exposures to Bob
    const bobExplainRes = await sendReq(`/records/${shareRec.id}/explain`, {
      method: "GET",
      headers: bobAuth,
    });
    assert.equal(bobExplainRes.status, 200, label);
    assert.deepEqual(await bobExplainRes.json(), { chain: [], exposures: [] }, label);

    // Unknown sub-routes return 404 (not accidentally matching GET /records/:id)
    assert.equal(
      (await sendReq(`/records/${shareRec.id}/unknown`, { method: "GET", headers: aliceAuth })).status,
      404,
      `${label}: unknown sub-route`,
    );
    assert.equal(
      (await sendReq(`/records/${shareRec.id}/explain/extra`, { method: "GET", headers: aliceAuth })).status,
      404,
      `${label}: extra path segment`,
    );
  }
});

test("GET /records/:id/explain works in Sealed mode for sealed provenance chains and respects mode segregation", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const sealedEnv = { DB, PROVIDER_MODE: "sealed" };
  const base = await startNodeServer(t, { env: { PROVIDER_MODE: "sealed" } });
  const auth = { authorization: "Bearer alice", "content-type": "application/json" };

  // Seed an assist record in Worker DB to confirm Sealed mode rejects explain on it
  const unified = await new Provider(d1Driver(DB)).init();
  await unified.createGrant("alice", { kind: "assist", grantee: "ai" });
  const seededAssist = await unified.add("alice", {
    profile: "assist",
    content: "plain",
    provenance: { source: "seed" },
  });

  for (const [label, sendReq] of [
    ["worker", (path, init) => workerReq(path, init, sealedEnv)],
    ["node", (path, init) => fetch(`${base}${path}`, init)],
  ]) {
    const r1 = await (await sendReq("/records", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        profile: "sealed",
        ciphertext: "cipher-1",
        provenance: { source: "vault-1" },
      }),
    })).json();
    const r2 = await (await sendReq("/records", {
      method: "POST",
      headers: auth,
      body: JSON.stringify({
        profile: "sealed",
        ciphertext: "cipher-2",
        provenance: { source: "vault-2" },
        derived_from: [r1.id],
      }),
    })).json();

    const expRes = await sendReq(`/records/${r2.id}/explain`, { method: "GET", headers: auth });
    assert.equal(expRes.status, 200, label);
    const exp = await expRes.json();
    assert.deepEqual(exp.chain.map(c => c.id), [r2.id, r1.id], label);
    assert.deepEqual(exp.exposures, [], label);
    assert.ok(!JSON.stringify(exp).includes("cipher-"), label);
  }

  // Sealed Worker rejects explain on seeded assist record with 403
  const forbiddenExp = await workerReq(
    `/records/${seededAssist.id}/explain`,
    { method: "GET", headers: auth },
    sealedEnv,
  );
  assert.equal(forbiddenExp.status, 403);
  assert.equal((await forbiddenExp.json()).required_mode, "connected");
});
