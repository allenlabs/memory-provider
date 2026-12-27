import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import worker from "../deploy/cloudflare/worker.mjs";
import { createAppServer } from "../src/server.mjs";
import { Provider } from "../src/store.mjs";
import { authenticateRequest, verifyJwt, AuthError } from "../src/auth.mjs";
import {
  MemoryRateLimiter,
  D1RateLimiter,
  checkRateLimit,
  rateLimitKey,
  clientIpOf,
} from "../src/rate-limit.mjs";
import {
  allowsPlaintext,
  isValidConnectorGrantee,
  validateConnectorPlaintextGrant,
} from "../src/connectors/plaintext.mjs";
import { hasActiveConnectorPlaintextGrant } from "../src/connectors/edgeever.mjs";
import { NotionConnector } from "../src/connectors/notion.mjs";
import { exportVault } from "../src/connectors/obsidian-vault.mjs";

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

async function generateSigningKey(alg, kid) {
  let genParams;
  let signParams;
  if (alg === "RS256") {
    genParams = {
      name: "RSASSA-PKCS1-v1_5",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    };
    signParams = { name: "RSASSA-PKCS1-v1_5" };
  } else if (alg === "PS256") {
    genParams = {
      name: "RSA-PSS",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    };
    signParams = { name: "RSA-PSS", saltLength: 32 };
  } else if (alg === "ES256") {
    genParams = { name: "ECDSA", namedCurve: "P-256" };
    signParams = { name: "ECDSA", hash: "SHA-256" };
  } else if (alg === "EdDSA") {
    genParams = { name: "Ed25519" };
    signParams = { name: "Ed25519" };
  } else {
    throw new Error(`unsupported test alg: ${alg}`);
  }
  const pair = await subtle.generateKey(genParams, true, ["sign", "verify"]);
  const publicJwk = {
    ...(await subtle.exportKey("jwk", pair.publicKey)),
    kid,
    use: "sig",
    alg,
  };
  delete publicJwk.key_ops;

  async function sign(payload, headerOverrides = {}) {
    const header = { typ: "JWT", alg, kid, ...headerOverrides };
    const headerB64 = b64url(JSON.stringify(header));
    const payloadB64 = b64url(JSON.stringify(payload));
    const input = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const sig = await subtle.sign(signParams, pair.privateKey, input);
    return `${headerB64}.${payloadB64}.${b64url(new Uint8Array(sig))}`;
  }

  return { publicJwk, privateKey: pair.privateKey, sign };
}

function makeJwksFetch(getKeys, { status = 200, cacheControl = "max-age=300", onFetch } = {}) {
  let calls = 0;
  const fn = async (url, init) => {
    calls++;
    if (onFetch) onFetch(url, init, calls);
    if (status !== 200) return new Response("error", { status });
    const keys = typeof getKeys === "function" ? getKeys(calls) : getKeys;
    return new Response(JSON.stringify({ keys }), {
      status: 200,
      headers: {
        "content-type": "application/json",
        ...(cacheControl ? { "cache-control": cacheControl } : {}),
      },
    });
  };
  fn.getCalls = () => calls;
  return fn;
}

// =========================================================================
// 1. Allen Labs Auth JWT / JWKS verification
// =========================================================================

test("JWT verification supports RS256, ES256, PS256, and EdDSA and extracts sub as owner", async () => {
  const now = 1_800_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const algs = ["RS256", "ES256", "PS256", "EdDSA"];
  const generated = await Promise.all(
    algs.map((alg, idx) => generateSigningKey(alg, `kid-${alg}-${idx}`)),
  );
  const jwksFetch = makeJwksFetch(generated.map(g => g.publicJwk));

  for (let i = 0; i < algs.length; i++) {
    const token = await generated[i].sign({
      sub: `allen-user-${algs[i]}`,
      iss: "https://auth.allenlabs.test",
      aud: "ams-memory",
      iat: nowSec - 10,
      nbf: nowSec - 5,
      exp: nowSec + 300,
    });
    const result = await authenticateRequest(
      new Request("https://example.org/records", {
        headers: { authorization: `Bearer ${token}` },
      }),
      {
        AUTH_JWKS_URL: JWKS_URL,
        AUTH_ISSUER: "https://auth.allenlabs.test",
        AUTH_AUDIENCE: "ams-memory",
        fetch: jwksFetch,
      },
      { now },
    );
    assert.equal(result.ok, true, algs[i]);
    assert.equal(result.mode, "jwt");
    assert.equal(result.owner, `allen-user-${algs[i]}`);
  }
  // JWKS should have been cached across all 4 verifications.
  assert.equal(jwksFetch.getCalls(), 1);
});

test("JWT verification rejects invalid signatures, expired/nbf/iss/aud/sub, alg confusion, and dev bearer", async () => {
  const now = 1_800_000_000_000;
  const nowSec = Math.floor(now / 1000);
  const rsa = await generateSigningKey("RS256", "rsa-1");
  const otherRsa = await generateSigningKey("RS256", "rsa-1");
  const jwksFetch = makeJwksFetch([rsa.publicJwk]);
  const env = {
    AUTH_JWKS_URL: JWKS_URL,
    AUTH_ISSUER: "https://auth.allenlabs.test",
    AUTH_AUDIENCE: "ams-memory",
    fetch: jwksFetch,
  };
  const validClaims = {
    sub: "usr_alice",
    iss: "https://auth.allenlabs.test",
    aud: ["ams-memory", "other-aud"],
    exp: nowSec + 120,
  };

  // Sanity check valid token with aud array
  const okToken = await rsa.sign(validClaims);
  const ok = await authenticateRequest(
    new Request("https://example.org/records", {
      headers: { authorization: `Bearer ${okToken}` },
    }),
    env,
    { now },
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.owner, "usr_alice");

  // Tampered payload
  const [h, , s] = okToken.split(".");
  const tamperedPayload = `${h}.${b64url(JSON.stringify({ ...validClaims, sub: "usr_admin" }))}.${s}`;

  // alg: none attack
  const algNone = `${b64url(JSON.stringify({ typ: "JWT", alg: "none" }))}.${b64url(JSON.stringify(validClaims))}.sig`;

  // HS256 alg-confusion attack
  const algHs256 = `${b64url(JSON.stringify({ typ: "JWT", alg: "HS256", kid: "rsa-1" }))}.${b64url(JSON.stringify(validClaims))}.${b64url("fakesig")}`;

  // Embedded untrusted jwk header signed by attacker key
  const embeddedJwkToken = await otherRsa.sign(validClaims, { jwk: otherRsa.publicJwk });

  // Unsupported crit header
  const critToken = await rsa.sign(validClaims, { crit: ["exp"] });

  const badTokens = [
    ["dev bearer rejected when AUTH_JWKS_URL set", "alice"],
    ["malformed 2-part", "abc.def"],
    ["tampered payload", tamperedPayload],
    ["wrong signing key", await otherRsa.sign(validClaims)],
    ["alg none", algNone],
    ["alg HS256 confusion", algHs256],
    ["embedded attacker jwk ignored", embeddedJwkToken],
    ["unsupported crit header", critToken],
    ["expired token", await rsa.sign({ ...validClaims, exp: nowSec - 1 })],
    ["exp equal to now", await rsa.sign({ ...validClaims, exp: nowSec })],
    ["missing exp", await rsa.sign({ sub: "usr_alice", iss: validClaims.iss, aud: "ams-memory" })],
    ["future nbf", await rsa.sign({ ...validClaims, nbf: nowSec + 60 })],
    ["wrong iss", await rsa.sign({ ...validClaims, iss: "https://evil.example" })],
    ["wrong aud", await rsa.sign({ ...validClaims, aud: "other-app" })],
    ["missing sub", await rsa.sign({ iss: validClaims.iss, aud: "ams-memory", exp: nowSec + 60 })],
    ["whitespace sub", await rsa.sign({ ...validClaims, sub: " alice " })],
  ];

  for (const [label, token] of badTokens) {
    const res = await authenticateRequest(
      new Request("https://example.org/records", {
        headers: { authorization: `Bearer ${token}` },
      }),
      env,
      { now },
    );
    assert.equal(res.ok, false, `should reject: ${label}`);
    assert.equal(res.status, 401, `should return 401: ${label}`);
  }
});

test("JWT verification handles JWKS key rotation with cooldown and fails closed on JWKS outage", async () => {
  let now = 1_800_000_000_000;
  const exp = Math.floor(now / 1000) + 600;
  const key1 = await generateSigningKey("ES256", "k1");
  const key2 = await generateSigningKey("ES256", "k2");

  let activeKeys = [key1.publicJwk];
  const jwksFetch = makeJwksFetch(() => activeKeys);

  const t1 = await key1.sign({ sub: "alice", exp });
  const t2 = await key2.sign({ sub: "alice", exp });

  // First call caches k1
  assert.equal((await verifyJwt(t1, { jwksUrl: JWKS_URL, fetch: jwksFetch, now })).owner, "alice");
  assert.equal(jwksFetch.getCalls(), 1);

  // Rotate keys on server to include k2
  activeKeys = [key1.publicJwk, key2.publicJwk];

  // Within cooldown (1s later), unknown kid does not hammer JWKS
  await assert.rejects(
    verifyJwt(t2, { jwksUrl: JWKS_URL, fetch: jwksFetch, now: now + 1000, refreshCooldownMs: 10_000 }),
    AuthError,
  );
  assert.equal(jwksFetch.getCalls(), 1);

  // After cooldown (15s later), unknown kid triggers a single JWKS refresh and succeeds
  now += 15_000;
  const rotated = await verifyJwt(t2, { jwksUrl: JWKS_URL, fetch: jwksFetch, now, refreshCooldownMs: 10_000 });
  assert.equal(rotated.owner, "alice");
  assert.equal(jwksFetch.getCalls(), 2);

  // Unreachable JWKS fails closed with 503
  const brokenFetch = async () => { throw new Error("network down"); };
  const outage = await authenticateRequest(
    new Request("https://example.org/records", { headers: { authorization: `Bearer ${t1}` } }),
    { AUTH_JWKS_URL: JWKS_URL, fetch: brokenFetch },
    { now },
  );
  assert.equal(outage.ok, false);
  assert.equal(outage.status, 503);
});

test("Worker and Node server enforce JWT auth when AUTH_JWKS_URL is set and dev bearer when unset", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const now = 1_800_000_000_000;
  const exp = Math.floor(now / 1000) + 300;
  const key = await generateSigningKey("ES256", "prod-k1");
  const jwksFetch = makeJwksFetch([key.publicJwk]);

  const jwtAlice = await key.sign({ sub: "jwt-alice", exp });
  const jwtBob = await key.sign({ sub: "jwt-bob", exp });

  const prodEnv = {
    DB,
    AUTH_JWKS_URL: JWKS_URL,
    fetch: jwksFetch,
    now: () => now,
  };

  // Dev bearer fails with 401 in production mode
  const devRejected = await worker.fetch(
    new Request("https://example.org/records", {
      method: "POST",
      headers: {
        authorization: "Bearer jwt-alice",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ciphertext: "enc", provenance: { source: "test" } }),
    }),
    prodEnv,
  );
  assert.equal(devRejected.status, 401);

  // Valid JWT creates record under verified `sub` owner
  const createdRes = await worker.fetch(
    new Request("https://example.org/records", {
      method: "POST",
      headers: {
        authorization: `Bearer ${jwtAlice}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ ciphertext: "enc-jwt", provenance: { source: "test" } }),
    }),
    prodEnv,
  );
  assert.equal(createdRes.status, 201);
  const rec = await createdRes.json();
  assert.equal(rec.owner, "jwt-alice");

  // Bob's JWT cannot read Alice's sealed record
  const bobRead = await worker.fetch(
    new Request(`https://example.org/records/${rec.id}`, {
      headers: { authorization: `Bearer ${jwtBob}` },
    }),
    prodEnv,
  );
  assert.equal(bobRead.status, 200);
  assert.equal(await bobRead.json(), null);

  // Node HTTP server with AUTH_JWKS_URL enforces JWT too
  const appServer = createAppServer({
    env: { AUTH_JWKS_URL: JWKS_URL, RATE_LIMIT_PER_MIN: "5" },
    fetch: jwksFetch,
    now: () => now,
  });
  await new Promise(resolve => appServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    appServer.close(resolve);
    appServer.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${appServer.address().port}`;

  const nodeDevRes = await fetch(`${base}/records`, {
    method: "POST",
    headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: JSON.stringify({ ciphertext: "enc", provenance: { source: "node" } }),
  });
  assert.equal(nodeDevRes.status, 401);

  const nodeJwtRes = await fetch(`${base}/records`, {
    method: "POST",
    headers: { authorization: `Bearer ${jwtAlice}`, "content-type": "application/json" },
    body: JSON.stringify({ ciphertext: "enc-node", provenance: { source: "node" } }),
  });
  assert.equal(nodeJwtRes.status, 201);
  assert.equal((await nodeJwtRes.json()).owner, "jwt-alice");
});

// =========================================================================
// 2. Rate limiting (D1 counter + in-memory, IP+owner, /api/connect/*/test)
// =========================================================================

test("MemoryRateLimiter and D1RateLimiter enforce per-minute windows and reset on next minute", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const d1Limiter = new D1RateLimiter(d1(db));
  const memLimiter = new MemoryRateLimiter();

  const t0 = 1_800_000_000_000; // exact minute boundary
  for (const limiter of [memLimiter, d1Limiter]) {
    const k = rateLimitKey("api", "198.51.100.1", "alice");
    const r1 = await limiter.check(k, { limit: 2, now: t0 + 1000 });
    const r2 = await limiter.check(k, { limit: 2, now: t0 + 2000 });
    const r3 = await limiter.check(k, { limit: 2, now: t0 + 3000 });
    assert.equal(r1.allowed, true);
    assert.equal(r1.remaining, 1);
    assert.equal(r2.allowed, true);
    assert.equal(r2.remaining, 0);
    assert.equal(r3.allowed, false);
    assert.equal(r3.remaining, 0);
    assert.ok(r3.retryAfter >= 1 && r3.retryAfter <= 60);

    // Different owner on same IP has independent bucket
    const bob = await limiter.check(
      rateLimitKey("api", "198.51.100.1", "bob"),
      { limit: 2, now: t0 + 3000 },
    );
    assert.equal(bob.allowed, true);

    // Next minute resets the counter
    const nextMin = await limiter.check(k, { limit: 2, now: t0 + 60_001 });
    assert.equal(nextMin.allowed, true);
    assert.equal(nextMin.count, 1);
  }
});

test("checkRateLimit falls back to in-memory counter when D1 throws", async () => {
  const brokenDb = {
    prepare() { throw new Error("D1 offline"); },
  };
  const fallback = new MemoryRateLimiter();
  const key = rateLimitKey("api", "203.0.113.5", "alice");
  const now = 1_800_000_000_000;

  assert.equal((await checkRateLimit({ db: brokenDb, fallback, key, limit: 1, now })).allowed, true);
  assert.equal((await checkRateLimit({ db: brokenDb, fallback, key, limit: 1, now })).allowed, false);
});

test("Worker enforces D1 rate limits by IP+owner and protects /api/connect/*/test public relays", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  let now = 1_800_000_000_000;
  let upstreamCalls = 0;

  const env = {
    DB,
    RATE_LIMIT_PER_MIN: "3",
    RATE_LIMIT_CONNECT_TEST_PER_MIN: "2",
    now: () => now,
    fetch: async () => {
      upstreamCalls++;
      return Response.json({ notes: [], name: "Bot" });
    },
  };

  // Public /api/connect/edgeever/test relay is capped per IP (limit=2),
  // and rotating fake Authorization headers cannot bypass it.
  const callEdgeEverTest = (ip, authHeader) => worker.fetch(
    new Request("https://example.org/api/connect/edgeever/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        ...(authHeader ? { authorization: authHeader } : {}),
      },
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "ee-tok" }),
    }),
    env,
  );

  assert.equal((await callEdgeEverTest("203.0.113.10")).status, 200);
  assert.equal((await callEdgeEverTest("203.0.113.10", "Bearer spoof-1")).status, 200);
  const blockedRelay = await callEdgeEverTest("203.0.113.10", "Bearer spoof-2");
  assert.equal(blockedRelay.status, 429);
  assert.equal(blockedRelay.headers.get("x-ratelimit-limit"), "2");
  assert.equal(blockedRelay.headers.get("x-ratelimit-remaining"), "0");
  assert.ok(Number(blockedRelay.headers.get("retry-after")) >= 1);
  assert.equal(upstreamCalls, 2); // Blocked request never reached upstream!

  // A different IP is still allowed on /api/connect/edgeever/test
  assert.equal((await callEdgeEverTest("203.0.113.11")).status, 200);
  assert.equal(upstreamCalls, 3);

  // /api/connect/notion/test also gets the stricter connect-test limit (limit=2)
  const callNotionTest = (ip, owner) => worker.fetch(
    new Request("https://example.org/api/connect/notion/test", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        authorization: `Bearer ${owner}`,
      },
      body: JSON.stringify({ token: "ntn_tok" }),
    }),
    env,
  );
  assert.equal((await callNotionTest("203.0.113.20", "alice")).status, 200);
  assert.equal((await callNotionTest("203.0.113.20", "alice")).status, 200);
  assert.equal((await callNotionTest("203.0.113.20", "alice")).status, 429);
  // Different owner behind same IP has separate bucket
  assert.equal((await callNotionTest("203.0.113.20", "bob")).status, 200);

  // General API routes use IP+owner bucket (limit=3)
  const postRecord = (ip, owner) => worker.fetch(
    new Request("https://example.org/records", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": ip,
        authorization: `Bearer ${owner}`,
      },
      body: JSON.stringify({ ciphertext: "enc", provenance: { source: "rl-test" } }),
    }),
    env,
  );
  assert.equal((await postRecord("203.0.113.30", "alice")).status, 201);
  assert.equal((await postRecord("203.0.113.30", "alice")).status, 201);
  assert.equal((await postRecord("203.0.113.30", "alice")).status, 201);
  const blockedApi = await postRecord("203.0.113.30", "alice");
  assert.equal(blockedApi.status, 429);
  assert.equal((await blockedApi.json()).error, "rate limit exceeded");

  // Same IP, different owner still succeeds
  assert.equal((await postRecord("203.0.113.30", "bob")).status, 201);

  // Advancing to the next minute resets both relay and API buckets
  now += 60_000;
  assert.equal((await callEdgeEverTest("203.0.113.10")).status, 200);
  assert.equal((await postRecord("203.0.113.30", "alice")).status, 201);
});

test("Worker enforces in-memory rate limits when DB is absent and Node server enforces rate limits", async t => {
  const rateLimiter = new MemoryRateLimiter();
  const env = {
    rateLimiter,
    RATE_LIMIT_CONNECT_TEST_PER_MIN: "1",
    fetch: async () => Response.json({ notes: [] }),
  };

  const r1 = await worker.fetch(
    new Request("https://example.org/api/connect/edgeever/test", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77, 10.0.0.1" },
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "tok" }),
    }),
    env,
  );
  assert.equal(r1.status, 200);

  const r2 = await worker.fetch(
    new Request("https://example.org/api/connect/edgeever/test", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "198.51.100.77, 10.0.0.2" },
      body: JSON.stringify({ base_url: "https://ee.example.test", token: "tok" }),
    }),
    env,
  );
  assert.equal(r2.status, 429);

  // Node server rate limiting
  const appServer = createAppServer({
    env: { RATE_LIMIT_PER_MIN: "2" },
    rateLimiter: new MemoryRateLimiter(),
  });
  await new Promise(resolve => appServer.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => {
    appServer.close(resolve);
    appServer.closeAllConnections();
  }));
  const base = `http://127.0.0.1:${appServer.address().port}`;
  const reqInit = {
    method: "POST",
    headers: { authorization: "Bearer alice", "content-type": "application/json" },
    body: JSON.stringify({ ciphertext: "c", provenance: { source: "s" } }),
  };
  assert.equal((await fetch(`${base}/records`, reqInit)).status, 201);
  assert.equal((await fetch(`${base}/records`, reqInit)).status, 201);
  const res3 = await fetch(`${base}/records`, reqInit);
  assert.equal(res3.status, 429);
  assert.equal(res3.headers.get("x-ratelimit-limit"), "2");
  assert.equal(res3.headers.get("x-ratelimit-remaining"), "0");

  // clientIpOf helper normalizes IPv4-mapped IPv6
  assert.equal(clientIpOf({ headers: {}, socket: { remoteAddress: "::ffff:127.0.0.1" } }), "127.0.0.1");
});

// =========================================================================
// 3. connector_plaintext grant issuance: grantee required + stricter scoping
// =========================================================================

test("connector_plaintext grant issuance requires specific non-wildcard grantee and explicit scoping", async () => {
  const provider = await new Provider().init();
  const future = new Date(Date.now() + 3600_000).toISOString();
  const past = new Date(Date.now() - 3600_000).toISOString();

  // Missing or invalid grantees rejected
  for (const badGrantee of [undefined, null, "", "   ", "*", "all", "ALL", "notion edgeever", "bad/name", " notion "]) {
    await assert.rejects(
      provider.createGrant("alice", {
        kind: "connector_plaintext",
        grantee: badGrantee,
        scope: ["rec-1"],
      }),
      /grantee/,
      `expected grantee rejection for ${JSON.stringify(badGrantee)}`,
    );
  }

  // Omitted, null, empty, or malformed scope rejected
  for (const badScope of [undefined, null, [], [""], ["  "], [123], "some-id", {}]) {
    await assert.rejects(
      provider.createGrant("alice", {
        kind: "connector_plaintext",
        grantee: "notion",
        scope: badScope,
      }),
      /scope/,
      `expected scope rejection for ${JSON.stringify(badScope)}`,
    );
  }

  // scope: "all" without expires_at or with invalid/past expires_at rejected
  await assert.rejects(
    provider.createGrant("alice", { kind: "connector_plaintext", grantee: "notion", scope: "all" }),
    /expires_at/,
  );
  await assert.rejects(
    provider.createGrant("alice", {
      kind: "connector_plaintext",
      grantee: "notion",
      scope: "all",
      expires_at: past,
    }),
    /expires_at/,
  );
  await assert.rejects(
    provider.createGrant("alice", {
      kind: "connector_plaintext",
      grantee: "notion",
      scope: "all",
      expires_at: "not-a-date",
    }),
    /expires_at/,
  );

  // Scoped array with past expires_at also rejected
  await assert.rejects(
    provider.createGrant("alice", {
      kind: "connector_plaintext",
      grantee: "notion",
      scope: ["rec-1"],
      expires_at: past,
    }),
    /expires_at/,
  );

  // Valid record-scoped grant succeeds and deduplicates/trims record IDs
  const scopedGrant = await provider.createGrant("alice", {
    kind: "connector_plaintext",
    grantee: "notion",
    scope: [" rec-1 ", "rec-1", "rec-2"],
  });
  assert.equal(scopedGrant.grantee, "notion");
  assert.deepEqual(scopedGrant.scope, ["rec-1", "rec-2"]);
  assert.equal(scopedGrant.expires_at, null);

  // Valid time-bounded scope: "all" grant succeeds
  const timedAllGrant = await provider.createGrant("alice", {
    kind: "connector_plaintext",
    grantee: "edgeever",
    scope: "all",
    expires_at: future,
  });
  assert.equal(timedAllGrant.grantee, "edgeever");
  assert.equal(timedAllGrant.scope, "all");
  assert.equal(timedAllGrant.expires_at, future);

  assert.equal(isValidConnectorGrantee("notion"), true);
  assert.equal(isValidConnectorGrantee("*"), false);
  assert.equal(isValidConnectorGrantee("all"), false);
  assert.throws(() => validateConnectorPlaintextGrant({}), /grantee/);
});

test("allowsPlaintext and connectors reject missing/wildcard grantee and null/missing scope", async () => {
  const record = {
    id: "rec-1",
    owner: "alice",
    profile: "assist",
    content: "sensitive plaintext",
    created_at: "2026-01-01T00:00:00.000Z",
  };
  const baseGrant = {
    id: "g-1",
    owner: "alice",
    kind: "connector_plaintext",
    grantee: "notion",
    scope: ["rec-1"],
    expires_at: null,
    revoked: false,
  };

  // Positive check
  assert.equal(allowsPlaintext(baseGrant, record, "notion"), true);
  assert.equal(allowsPlaintext(baseGrant, record, "edgeever"), false);
  assert.equal(allowsPlaintext(baseGrant, { ...record, id: "rec-2" }, "notion"), false);

  // Previously permissive bypasses MUST now fail closed
  const bypassAttempts = [
    { ...baseGrant, grantee: null },
    { ...baseGrant, grantee: undefined },
    { ...baseGrant, grantee: "" },
    { ...baseGrant, grantee: "*" },
    { ...baseGrant, grantee: "all" },
    { ...baseGrant, scope: null },
    { ...baseGrant, scope: undefined },
    { ...baseGrant, scope: [] },
    { ...baseGrant, owner: "bob" },
    { ...baseGrant, expires_at: "not-a-date" },
  ];

  for (const grant of bypassAttempts) {
    assert.equal(allowsPlaintext(grant, record, "notion"), false);
    assert.equal(hasActiveConnectorPlaintextGrant([grant], record, { grantee: "notion" }), false);
  }

  // EdgeEver, Notion, and Obsidian connectors all reject wildcard/null grantee grants
  const wildcardGrant = { ...baseGrant, grantee: "*" };
  const nullGranteeGrant = { ...baseGrant, grantee: null };
  const nullScopeGrant = { ...baseGrant, scope: null };

  assert.equal(hasActiveConnectorPlaintextGrant([wildcardGrant], record, { grantee: "edgeever" }), false);
  assert.equal(hasActiveConnectorPlaintextGrant([nullGranteeGrant], record, { grantee: "edgeever" }), false);
  assert.equal(hasActiveConnectorPlaintextGrant([nullScopeGrant], record, { grantee: "edgeever" }), false);

  const notion = new NotionConnector({
    token: "secret",
    databaseId: "db",
    fetch: async () => { throw new Error("must not call fetch"); },
  });
  for (const bad of [wildcardGrant, nullGranteeGrant, nullScopeGrant]) {
    await assert.rejects(notion.save(record, { grant: bad }), /connector_plaintext/);
    assert.throws(() => exportVault([record], { grant: bad }), /connector_plaintext/);
  }
});

test("Worker /grants endpoint rejects invalid connector_plaintext grants with 400 and importAll skips them", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = { DB: d1(db) };
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };

  // Missing grantee -> 400
  const noGrantee = await worker.fetch(
    new Request("https://example.org/grants", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "connector_plaintext", scope: ["rec-1"] }),
    }),
    env,
  );
  assert.equal(noGrantee.status, 400);
  assert.match((await noGrantee.json()).error, /grantee/);

  // Wildcard grantee -> 400
  const wildGrantee = await worker.fetch(
    new Request("https://example.org/grants", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "connector_plaintext", grantee: "*", scope: ["rec-1"] }),
    }),
    env,
  );
  assert.equal(wildGrantee.status, 400);

  // Missing scope -> 400
  const noScope = await worker.fetch(
    new Request("https://example.org/grants", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion" }),
    }),
    env,
  );
  assert.equal(noScope.status, 400);
  assert.match((await noScope.json()).error, /scope/);

  // scope: "all" without expires_at -> 400
  const unboundedAll = await worker.fetch(
    new Request("https://example.org/grants", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion", scope: "all" }),
    }),
    env,
  );
  assert.equal(unboundedAll.status, 400);
  assert.match((await unboundedAll.json()).error, /expires_at/);

  // Valid scoped grant -> 201
  const valid = await worker.fetch(
    new Request("https://example.org/grants", {
      method: "POST",
      headers,
      body: JSON.stringify({ kind: "connector_plaintext", grantee: "notion", scope: ["rec-1"] }),
    }),
    env,
  );
  assert.equal(valid.status, 201);
  const created = await valid.json();
  assert.equal(created.grantee, "notion");
  assert.deepEqual(created.scope, ["rec-1"]);

  // importAll skips malformed connector_plaintext grants (missing/wildcard grantee or empty scope)
  const provider = await new Provider().init();
  const imported = await provider.importAll("alice", {
    spec_version: "0.1",
    records: [],
    grants: [
      { id: "g-bad-1", owner: "alice", kind: "connector_plaintext", grantee: null, scope: ["r1"], expires_at: null, revoked: false },
      { id: "g-bad-2", owner: "alice", kind: "connector_plaintext", grantee: "*", scope: ["r1"], expires_at: null, revoked: false },
      { id: "g-bad-3", owner: "alice", kind: "connector_plaintext", grantee: "notion", scope: [], expires_at: null, revoked: false },
      { id: "g-good", owner: "alice", kind: "connector_plaintext", grantee: "notion", scope: ["r1"], expires_at: null, revoked: false },
    ],
    loss_report: [],
  });
  assert.equal(imported.imported_grants, 1);
  assert.equal(
    imported.loss_report.filter(x => x.reason === "invalid_grant").length,
    3,
  );
});
