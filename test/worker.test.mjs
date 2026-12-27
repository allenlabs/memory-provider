import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import worker from "../deploy/cloudflare/worker.mjs";
import { handleConnectRoutes } from "../src/connect-routes.mjs";
import { Provider } from "../src/store.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";

function d1(db) {
  return { prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      run: () => stmt.run(),
      bind: (...args) => ({
        run: () => stmt.run(...args),
        all: () => ({ results: stmt.all(...args) }),
      }),
    };
  }};
}

function request(path, init, DB) {
  return worker.fetch(new Request("https://example.org" + path, init), { DB });
}

test("public landing and health work without storage or credentials", async () => {
  const page = await request("/");
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  for (const term of ["Itnory", "Sealed", "Connected", 'action="/api/waitlist"'])
    assert.ok(html.includes(term));
  assert.deepEqual(await (await request("/health")).json(), { status: "ok" });
});

test("waitlist validates input, creates its table and ignores duplicates", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const submit = body => request("/api/waitlist", { method: "POST", body }, d1(db));
  for (const email of [null, 12, "", "a..b@example.org", "a@bad", "a@b@c.org", "a@b c.org"])
    assert.equal((await submit(JSON.stringify({ email }))).status, 400);
  assert.equal((await submit("{")).status, 400);
  const form = new FormData();
  form.set("email", "Test+beta@Example.org");
  assert.deepEqual(await (await submit(form)).json(), { ok: true });
  assert.deepEqual(await (await submit('{"email":" test+beta@example.org "}')).json(), { ok: true });
  const rows = db.prepare("SELECT * FROM itnory_waitlist").all();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "test+beta@example.org");
  assert.ok(rows[0].created_at);
});

test("records still require authentication and accept sealed writes", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const init = { method: "POST", body: JSON.stringify({
    ciphertext: "encrypted", provenance: { source: "test" },
  }) };
  assert.equal((await request("/records", init, DB)).status, 401);
  init.headers = { authorization: "Bearer owner" };
  assert.equal((await request("/records", init, DB)).status, 201);
});

test("landing honors explicit language, then browser preferences, defaulting to English", async () => {
  for (const [path, languages, lang] of [
    ["/", "", "en"],
    ["/", "fr, KO-KR, en-US", "ko"],
    ["/", "ko;q=0.4, en-GB;q=0.9", "en"],
    ["/", "ko;q=0", "en"],
    ["/", "fr, ja", "en"],
    ["/?lang=fr", "ko", "ko"],
    ["/?lang=en", "ko", "en"],
    ["/?lang=ko", "en", "ko"],
  ]) {
    const page = await request(path, { headers: { "Accept-Language": languages } });
    assert.equal(page.headers.get("content-language"), lang);
    assert.equal(page.headers.get("vary"), "Accept-Language");
    const html = await page.text();
    assert.ok(html.includes(`<html lang="${lang}">`));
    for (const option of ["ko", "en"])
      assert.ok(html.includes(`href="?lang=${option}"`));
    assert.ok(html.includes(`aria-current="true">${lang.toUpperCase()}</a>`));
    const terms = lang === "ko"
      ? ["두 요금제 모두 무료", "내 기기에서 암호화", "운영자도", "Assist 접근",
         "Itnory Provider가 내용을 읽을 수 없다", "Notion, EdgeEver, Obsidian", "명시적 선택",
         "대기 명단에 등록하기", "등록 중…", "이메일 주소를 확인", "대기 명단에 등록됐어요", "다시 시도해 주세요"]
      : ["Both plans are free", "your device encrypts", "our operators", "Assist access",
         "Itnory Provider can’t read", "Notion, EdgeEver, or Obsidian", "explicit choice",
         "Join the waitlist", "Joining…", "Please check your email", "You’re on the waitlist", "Please try again"];
    for (const term of terms) assert.ok(html.includes(term), term);
  }
});

// --- EdgeEver live connection (src/connect-routes.mjs) ---

const EE_BASE = "https://edgeever.example.test";
const EE_TOKEN = "ee-test-token-123";

const realFetch = globalThis.fetch;

function mockFetch(t, handler) {
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return handler(String(url), init);
  };
  t.after(() => { globalThis.fetch = realFetch; });
  return calls;
}

function eeRequest(path, body, { owner = null, DB } = {}) {
  const headers = { "content-type": "application/json" };
  if (owner) headers.authorization = `Bearer ${owner}`;
  return request(path, {
    method: "POST", headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  }, DB);
}

async function seed(db) {
  const driver = d1Driver(d1(db));
  const provider = await new Provider(driver).init();
  return { driver, provider };
}

function exposures(db, kind) {
  return db.prepare("SELECT data FROM ams_exposures").all()
    .map(r => JSON.parse(r.data))
    .filter(e => e.kind === kind);
}

test("edgeever connect test route rejects malformed input without calling upstream", async t => {
  const calls = mockFetch(t, () => { throw new Error("must not be called"); });
  const bad = [
    "{",
    "[1,2]",
    JSON.stringify({ token: EE_TOKEN }),
    JSON.stringify({ base_url: EE_BASE }),
    JSON.stringify({ base_url: EE_BASE, token: "" }),
    JSON.stringify({ base_url: EE_BASE, token: "a\nb" }),
    JSON.stringify({ base_url: EE_BASE, token: "aa bb" }),
    JSON.stringify({ base_url: EE_BASE, token: "x".repeat(513) }),
    JSON.stringify({ base_url: "ftp://edgeever.example.test", token: EE_TOKEN }),
    JSON.stringify({ base_url: "not a url", token: EE_TOKEN }),
    JSON.stringify({ base_url: `${EE_BASE}/app?x=1`, token: EE_TOKEN }),
    JSON.stringify({ base_url: `${EE_BASE}/app#frag`, token: EE_TOKEN }),
    JSON.stringify({ base_url: `${EE_BASE}?`, token: EE_TOKEN }),
    JSON.stringify({ base_url: `${EE_BASE}#`, token: EE_TOKEN }),
    JSON.stringify({ base_url: "https://user:pass@edgeever.example.test", token: EE_TOKEN }),
    JSON.stringify({ base_url: "https://x.example/" + "y".repeat(2048), token: EE_TOKEN }),
    JSON.stringify({ base_url: 42, token: EE_TOKEN }),
  ];
  for (const body of bad) {
    const res = await eeRequest("/api/connect/edgeever/test", body);
    assert.equal(res.status, 400, body);
    const text = await res.text();
    assert.ok(JSON.parse(text).error);
    // Error bodies must never echo credential material back.
    assert.ok(!text.includes(EE_TOKEN), `token echoed: ${body}`);
    assert.ok(!text.includes("user:pass"), `userinfo echoed: ${body}`);
    assert.ok(!text.includes("ftp://"), `base_url echoed: ${body}`);
  }
  assert.equal(calls.length, 0);
});

test("edgeever connect test route verifies credentials against EdgeEver", async t => {
  const calls = mockFetch(t, url => {
    assert.equal(url, `${EE_BASE}/api/notes?limit=1`);
    return Response.json({ notes: [] });
  });
  const res = await eeRequest("/api/connect/edgeever/test",
    { base_url: `${EE_BASE}/`, token: `  ${EE_TOKEN}  ` });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.headers.authorization, `Bearer ${EE_TOKEN}`);
});

test("edgeever connect test route maps upstream outcomes without leaking secrets", async t => {
  const cases = [
    [() => Response.json({ error: `bad token ${EE_TOKEN}` }, { status: 401 }), "edgeever_auth_failed"],
    [() => new Response("no", { status: 403 }), "edgeever_auth_failed"],
    [() => new Response("boom", { status: 500 }), "edgeever_error"],
    [() => { throw new TypeError("fetch failed"); }, "edgeever_unreachable"],
  ];
  for (const [handler, code] of cases) {
    mockFetch(t, handler);
    const res = await eeRequest("/api/connect/edgeever/test",
      { base_url: EE_BASE, token: EE_TOKEN });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(body, { ok: false, error: code });
    assert.ok(!JSON.stringify(body).includes(EE_TOKEN), "token leaked in response");
  }
});

test("edgeever connect test route stores nothing on the server", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  mockFetch(t, () => Response.json({ notes: [] }));
  const DB = d1(db);
  for (const body of [
    { base_url: EE_BASE, token: EE_TOKEN },
    { base_url: EE_BASE, token: "wrong-token" },
  ]) {
    await eeRequest("/api/connect/edgeever/test", body, { DB });
  }
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  assert.deepEqual(tables, []);
});

test("edgeever sync requires owner auth and valid input", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  mockFetch(t, () => Response.json({ id: "n1" }, { status: 201 }));
  const creds = { base_url: EE_BASE, token: EE_TOKEN };
  assert.equal((await eeRequest("/api/sync/edgeever", creds, { DB })).status, 401);
  for (const body of [
    "{",
    JSON.stringify({ base_url: EE_BASE }),
    JSON.stringify({ ...creds, record_ids: "rec-1" }),
    JSON.stringify({ ...creds, record_ids: [""] }),
    JSON.stringify({ ...creds, record_ids: Array(101).fill("rec-1") }),
  ]) {
    const res = await eeRequest("/api/sync/edgeever", body, { owner: "alice", DB });
    assert.equal(res.status, 400, body);
  }
});

test("edgeever sync pushes only the owner's active sealed records", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  const mine = [];
  for (const ciphertext of ["enc-1", "enc-2"]) {
    mine.push(await provider.add("alice", {
      profile: "sealed", ciphertext, provenance: { source: "test" },
    }));
  }
  await provider.add("bob", {
    profile: "sealed", ciphertext: "enc-3", provenance: { source: "test" },
  });
  await provider.forget("alice", mine[1].id);

  let n = 0;
  const calls = mockFetch(t, (url, init) => {
    assert.equal(url, `${EE_BASE}/api/notes`);
    assert.equal(init.method, "POST");
    assert.equal(init.headers.authorization, `Bearer ${EE_TOKEN}`);
    const payload = JSON.parse(init.body);
    assert.ok(payload.tags.includes("ams"));
    return Response.json({ id: `note-${++n}` }, { status: 201 });
  });
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.equal(body.pushed, 1);
  assert.deepEqual(body.results, [{ record_id: mine[0].id, note_id: "note-1" }]);
  assert.deepEqual(body.skipped, []);
  assert.ok(body.synced_at);
  assert.equal(calls.length, 1);
});

test("edgeever sync skips plaintext records without a connector_plaintext grant", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  await provider.createGrant("alice", { kind: "assist" });
  const rec = await provider.add("alice", {
    profile: "assist", content: "plaintext memory", provenance: { source: "test" },
  });
  const calls = mockFetch(t, () => { throw new Error("must not be called"); });
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pushed, 0);
  assert.deepEqual(body.skipped,
    [{ record_id: rec.id, reason: "connector_plaintext grant required" }]);
  assert.equal(calls.length, 0);
  assert.equal(exposures(db, "connector-sync-plaintext").length, 0);
});

test("edgeever sync pushes plaintext with a grant and logs an exposure", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  await provider.createGrant("alice", { kind: "assist" });
  const rec = await provider.add("alice", {
    profile: "assist", content: "plaintext memory", provenance: { source: "test" },
  });
  // Created through the real API path, not by writing the driver directly.
  await provider.createGrant("alice", { kind: "connector_plaintext", grantee: "edgeever" });
  mockFetch(t, () => Response.json({ id: "note-p1" }, { status: 201 }));
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pushed, 1);
  assert.deepEqual(body.results, [{ record_id: rec.id, note_id: "note-p1" }]);
  const logged = exposures(db, "connector-sync-plaintext");
  assert.equal(logged.length, 1);
  assert.equal(logged[0].record_id, rec.id);
  assert.equal(logged[0].grantee, "edgeever");
  assert.equal(logged[0].owner, "alice");
});

test("edgeever sync honors the record_ids filter and dedupes", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  const a = await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-1", provenance: { source: "test" },
  });
  await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-2", provenance: { source: "test" },
  });
  mockFetch(t, () => Response.json({ id: "note-1" }, { status: 201 }));
  const res = await eeRequest("/api/sync/edgeever", {
    base_url: EE_BASE, token: EE_TOKEN,
    record_ids: [a.id, a.id, "missing-id"],
  }, { owner: "alice", DB });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pushed, 1);
  assert.deepEqual(body.results, [{ record_id: a.id, note_id: "note-1" }]);
  assert.deepEqual(body.skipped,
    [{ record_id: "missing-id", reason: "not found or inactive" }]);
});

test("edgeever sync aborts on upstream failure with partial results", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  for (const ciphertext of ["enc-1", "enc-2"]) {
    await provider.add("alice", {
      profile: "sealed", ciphertext, provenance: { source: "test" },
    });
  }
  let n = 0;
  mockFetch(t, () => (++n === 1)
    ? Response.json({ id: "note-1" }, { status: 201 })
    : new Response("boom", { status: 500 }));
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 502);
  const body = await res.json();
  assert.equal(body.error, "edgeever_upstream");
  assert.equal(body.pushed, 1);
  assert.equal(body.results.length, 1);
});

test("edgeever sync maps upstream auth failure to edgeever_auth_failed", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-1", provenance: { source: "test" },
  });
  mockFetch(t, () => new Response("no", { status: 401 }));
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 502);
  assert.equal((await res.json()).error, "edgeever_auth_failed");
});

test("edgeever sync reports 503 when storage is unavailable", async t => {
  mockFetch(t, () => Response.json({ id: "n1" }, { status: 201 }));
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice" });
  assert.equal(res.status, 503);
  assert.deepEqual(await res.json(), { error: "Storage unavailable" });
});

test("edgeever sync never stores credentials on the server", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-1", provenance: { source: "test" },
  });
  mockFetch(t, () => Response.json({ id: "note-1" }, { status: 201 }));
  const res = await eeRequest("/api/sync/edgeever",
    { base_url: EE_BASE, token: EE_TOKEN }, { owner: "alice", DB });
  assert.equal(res.status, 200);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  assert.ok(tables.length > 0);
  for (const { name } of tables) {
    const rows = db.prepare(`SELECT * FROM "${name}"`).all();
    const stored = JSON.stringify(rows);
    assert.ok(!stored.includes(EE_TOKEN), `token leaked into ${name}`);
    assert.ok(!stored.includes(EE_BASE), `base_url leaked into ${name}`);
  }
});

test("landing renders the EdgeEver connection UI in Korean and English", async () => {
  const cases = [
    ["ko", ["EdgeEver 연결", "이 브라우저에 토큰 저장", "연결 테스트", "토큰 교체",
      "삭제", "저장된 토큰", "토큰은 Itnory 서버에 저장되지 않아요", "새 토큰을 입력하고"]],
    ["en", ["EdgeEver connection", "Save token in this browser", "Test connection",
      "Rotate token", "Remove", "Saved token", "never stored on Itnory", "Enter the new token"]],
  ];
  for (const [lang, terms] of cases) {
    const page = await request(`/?lang=${lang}`);
    assert.equal(page.headers.get("content-language"), lang);
    const html = await page.text();
    for (const term of terms) assert.ok(html.includes(term), `${lang}: ${term}`);
    for (const marker of [
      'id="edgeever-form"', 'id="edgeever-saved"', 'id="edgeever-masked"',
      'id="edgeever-rotate"', 'id="edgeever-delete"', 'id="edgeever-message"',
      'name="base_url"', 'name="token"', 'name="save_local"',
      'type="checkbox"', 'type="password"', "itnory.edgeever",
      "localStorage.setItem", "localStorage.removeItem", "confirm(",
      'action="/api/connect/edgeever/test"', "••••••••",
    ]) {
      assert.ok(html.includes(marker), `${lang}: ${marker}`);
    }
    // The waitlist form must stay the first form: the original script
    // binds to document.querySelector("form").
    assert.ok(html.indexOf('action="/api/waitlist"') < html.indexOf('id="edgeever-form"'));
    assert.ok(html.indexOf('id="edgeever-form"') < html.indexOf("Saved connection removed.") ||
      html.indexOf('id="edgeever-form"') < html.indexOf("저장된 연결 정보를 삭제했어요."));
  }
});

test("edgeever sync treats null record_ids as absent and trims padded ids", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const { provider } = await seed(db);
  const a = await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-1", provenance: { source: "test" },
  });
  await provider.add("alice", {
    profile: "sealed", ciphertext: "enc-2", provenance: { source: "test" },
  });
  mockFetch(t, () => Response.json({ id: "note-1" }, { status: 201 }));
  const all = await eeRequest("/api/sync/edgeever", {
    base_url: EE_BASE, token: EE_TOKEN, record_ids: null,
  }, { owner: "alice", DB });
  assert.equal(all.status, 200);
  assert.equal((await all.json()).pushed, 2);
  const padded = await eeRequest("/api/sync/edgeever", {
    base_url: EE_BASE, token: EE_TOKEN, record_ids: [`  ${a.id}  `],
  }, { owner: "alice", DB });
  assert.equal(padded.status, 200);
  const body = await padded.json();
  assert.equal(body.pushed, 1);
  assert.deepEqual(body.results, [{ record_id: a.id, note_id: "note-1" }]);
});

test("connect routes: exposure-log failure is reported, not a bare 500", async t => {
  const record = {
    id: "rec-p1", owner: "alice", profile: "assist", content: "plain",
    ciphertext: null, type: "fact", provenance: { source: "test" },
    derived_from: [], supersedes: null, status: "active",
    created_at: new Date().toISOString(),
  };
  const driver = {
    async init() {},
    async listRecords() { return [record]; },
    async listGrants() {
      return [{ id: "g1", owner: "alice", kind: "connector_plaintext",
        grantee: "edgeever", scope: "all", expires_at: null, revoked: false }];
    },
    async addExposure() { throw new Error("audit store down"); },
  };
  const fetchMock = async () => Response.json({ id: "note-1" }, { status: 201 });
  const res = await handleConnectRoutes(
    new Request("https://example.org/api/sync/edgeever", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base_url: EE_BASE, token: EE_TOKEN }),
    }),
    { DB: {} },
    { owner: "alice", makeDriver: () => driver, fetch: fetchMock },
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.pushed, 1);
  assert.deepEqual(body.results, [{ record_id: "rec-p1", note_id: "note-1" }]);
  assert.deepEqual(body.exposure_log_failed, ["rec-p1"]);
});

test("connect routes: driver is initialized once per storage binding", async () => {
  let inits = 0;
  const makeDriver = () => ({
    async init() { inits++; },
    async listRecords() { return []; },
    async listGrants() { return []; },
    async addExposure() {},
  });
  const env = { DB: {} };
  const call = () => handleConnectRoutes(
    new Request("https://example.org/api/sync/edgeever", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base_url: EE_BASE, token: EE_TOKEN }),
    }),
    env,
    { owner: "alice", makeDriver, fetch: async () => Response.json({}, { status: 200 }) },
  );
  assert.equal((await call()).status, 200);
  assert.equal((await call()).status, 200);
  assert.equal(inits, 1);
  // A different binding gets its own driver.
  await handleConnectRoutes(
    new Request("https://example.org/api/sync/edgeever", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ base_url: EE_BASE, token: EE_TOKEN }),
    }),
    { DB: {} },
    { owner: "alice", makeDriver, fetch: async () => Response.json({}, { status: 200 }) },
  );
  assert.equal(inits, 2);
});
