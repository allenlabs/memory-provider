import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import worker from "../deploy/cloudflare/worker.mjs";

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

function request(path, init, envOrDb) {
  const env = envOrDb && typeof envOrDb.prepare === "function"
    ? { DB: envOrDb }
    : (envOrDb ?? {});
  return worker.fetch(new Request("https://example.org" + path, init), env);
}

function allDatabaseStrings(db) {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
  const values = [];
  for (const { name } of tables) {
    values.push(name);
    for (const row of db.prepare(`SELECT * FROM "${name}"`).all()) {
      values.push(JSON.stringify(row));
    }
  }
  return values.join("\n");
}

function runLandingScript(html, { initialStorage = {}, fetchImpl } = {}) {
  const match = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, "landing HTML must contain an inline <script>");

  const makeEl = (extra = {}) => {
    const listeners = new Map();
    return {
      value: "",
      checked: false,
      disabled: false,
      textContent: "",
      focused: false,
      action: "",
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        const ev = { preventDefault() {}, ...event };
        for (const fn of listeners.get(type) ?? []) await fn(ev);
      },
      focus() { this.focused = true; },
      reset() {},
      ...extra,
    };
  };

  const waitlistBtn = makeEl();
  const waitlistForm = makeEl({
    action: "/api/waitlist",
    querySelector: () => waitlistBtn,
  });
  const waitlistOutput = makeEl();

  const apiTokenInput = makeEl();
  const tokenInput = makeEl();
  const dbIdInput = makeEl();
  const rememberCheckbox = makeEl();
  const maskedTokenEl = makeEl();
  const testBtn = makeEl();
  const syncBtn = makeEl();
  const rotateBtn = makeEl();
  const deleteBtn = makeEl();
  const notionOutput = makeEl();
  const notionButtons = [rotateBtn, deleteBtn, testBtn, syncBtn];
  const notionForm = makeEl({
    action: "/api/sync/notion",
    elements: {
      api_token: apiTokenInput,
      token: tokenInput,
      database_id: dbIdInput,
    },
    querySelectorAll: () => notionButtons,
  });

  const byId = {
    "waitlist-form": waitlistForm,
    "waitlist-output": waitlistOutput,
    "notion-form": notionForm,
    "notion-output": notionOutput,
    "notion-remember": rememberCheckbox,
    "notion-masked-token": maskedTokenEl,
    "notion-test": testBtn,
    "notion-sync": syncBtn,
    "notion-rotate": rotateBtn,
    "notion-delete": deleteBtn,
  };

  const store = new Map(Object.entries(initialStorage));
  const localStorage = {
    getItem: key => (store.has(key) ? store.get(key) : null),
    setItem: (key, val) => store.set(key, String(val)),
    removeItem: key => store.delete(key),
  };

  const context = vm.createContext({
    document: { getElementById: id => byId[id] ?? null },
    localStorage,
    FormData,
    fetch: fetchImpl ?? (async () => { throw new Error("unexpected fetch"); }),
  });

  vm.runInContext(match[1], context);
  return {
    elements: {
      apiTokenInput,
      tokenInput,
      dbIdInput,
      rememberCheckbox,
      maskedTokenEl,
      testBtn,
      syncBtn,
      rotateBtn,
      deleteBtn,
      notionOutput,
      notionForm,
    },
    store,
  };
}

test("public landing and health work without storage or credentials", async () => {
  const page = await request("/");
  assert.match(page.headers.get("content-type"), /text\/html/);
  const html = await page.text();
  for (const term of [
    "Itnory", "Sealed", "Connected",
    'action="/api/waitlist"',
    'action="/api/sync/notion"',
    "/api/connect/notion/test",
    "/api/sync/notion",
    'id="notion-remember"',
    'id="notion-masked-token"',
    'id="notion-rotate"',
    'id="notion-delete"',
    'id="notion-test"',
    'id="notion-sync"',
  ])
    assert.ok(html.includes(term), term);
  for (const forbidden of [
    "CONNECTION_SECRET",
    "itnory_connections",
    'action="/api/connect/notion"',
    "/api/connect/status",
  ])
    assert.ok(!html.includes(forbidden), `unexpected term: ${forbidden}`);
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
         "대기 명단에 등록하기", "등록 중…", "이메일 주소를 확인", "대기 명단에 등록됐어요", "다시 시도해 주세요",
         "Notion 연결", "서버에 저장되거나 기록되지 않으며", "localStorage", "평문 grant 경고:", "connector_plaintext",
         "Notion Integration 토큰", "Notion 데이터베이스 ID", "이 브라우저 localStorage에 토큰 저장",
         "저장된 토큰:", "새 토큰으로 교체 (Rotate)", "저장된 토큰 삭제", "토큰 유효성 검사", "지금 동기화"]
      : ["Both plans are free", "your device encrypts", "our operators", "Assist access",
         "Itnory Provider can’t read", "Notion, EdgeEver, or Obsidian", "explicit choice",
         "Join the waitlist", "Joining…", "Please check your email", "You’re on the waitlist", "Please try again",
         "Connect Notion", "never stored or logged on the server", "localStorage", "Plaintext grant warning:", "connector_plaintext",
         "Notion integration token", "Notion database ID", "Save token in browser localStorage",
         "Saved token:", "Rotate token", "Delete saved token", "Test token", "Sync now"];
    for (const term of terms) assert.ok(html.includes(term), term);
  }
});

test("landing client script manages localStorage save, masking, rotate, delete, test, and sync", async () => {
  for (const lang of ["ko", "en"]) {
    const html = await (await request(`/?lang=${lang}`)).text();
    const calls = [];
    const env = runLandingScript(html, {
      fetchImpl: async (url, init) => {
        calls.push({ url, method: init.method, headers: init.headers, body: JSON.parse(init.body) });
        if (url === "/api/connect/notion/test") {
          return Response.json({
            ok: true,
            valid: true,
            provider: "notion",
            database_id: "db-local-1",
            database_title: "Memory DB",
          });
        }
        return Response.json({ ok: true, pushed: 2, skipped: [] });
      },
    });
    const { elements: el, store } = env;

    // Initial unsaved state
    assert.equal(el.rememberCheckbox.checked, false);
    assert.equal(el.deleteBtn.disabled, true);
    assert.equal(store.size, 0);

    // Per-request sync without checkbox checked does NOT save to localStorage
    el.apiTokenInput.value = "alice-bearer";
    el.tokenInput.value = "ntn_ephemeral_token_12345";
    el.dbIdInput.value = "db-local-1";
    await el.notionForm.trigger("submit");
    assert.equal(store.size, 0);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/sync/notion");
    assert.equal(calls[0].headers.Authorization, "Bearer alice-bearer");
    assert.deepEqual(calls[0].body, { token: "ntn_ephemeral_token_12345", database_id: "db-local-1" });

    // Checking the remember checkbox saves the typed token locally, masks it, and clears raw input
    el.rememberCheckbox.checked = true;
    await el.rememberCheckbox.trigger("change");
    assert.equal(store.size, 1);
    assert.equal(el.tokenInput.value, "");
    assert.equal(el.maskedTokenEl.textContent, "ntn_••••••••2345");
    assert.ok(!el.maskedTokenEl.textContent.includes("ephemeral"));
    assert.equal(el.deleteBtn.disabled, false);

    // Clicking Test uses the saved token from localStorage even though input is empty
    await el.testBtn.trigger("click");
    assert.equal(calls.length, 2);
    assert.equal(calls[1].url, "/api/connect/notion/test");
    assert.deepEqual(calls[1].body, { token: "ntn_ephemeral_token_12345", database_id: "db-local-1" });
    assert.ok(el.notionOutput.textContent.includes("Memory DB"));

    // Rotate with empty input prompts and focuses token input without clobbering saved token
    await el.rotateBtn.trigger("click");
    assert.equal(el.tokenInput.focused, true);
    assert.equal(el.maskedTokenEl.textContent, "ntn_••••••••2345");

    // Rotate with a new token replaces localStorage and updates masked display
    el.tokenInput.value = "secret_rotated_value_9999";
    await el.rotateBtn.trigger("click");
    assert.equal(el.tokenInput.value, "");
    assert.equal(el.maskedTokenEl.textContent, "secr••••••••9999");
    assert.equal(JSON.parse(store.get("itnory.notion.connection")).token, "secret_rotated_value_9999");

    // Subsequent sync sends the rotated token
    await el.notionForm.trigger("submit");
    assert.equal(calls.length, 3);
    assert.deepEqual(calls[2].body, { token: "secret_rotated_value_9999", database_id: "db-local-1" });

    // Short token (<= 10 chars) is masked completely without revealing characters
    el.tokenInput.value = "short123";
    await el.rotateBtn.trigger("click");
    assert.equal(el.maskedTokenEl.textContent, "••••••••");

    // Delete clears localStorage, unchecks box, resets masked display, disables delete
    await el.deleteBtn.trigger("click");
    assert.equal(store.size, 0);
    assert.equal(el.rememberCheckbox.checked, false);
    assert.equal(el.deleteBtn.disabled, true);
    assert.notEqual(el.maskedTokenEl.textContent, "••••••••");
  }

  // Reloading page with pre-existing localStorage restores masked token and database_id
  const html = await (await request("/?lang=en")).text();
  const reloaded = runLandingScript(html, {
    initialStorage: {
      "itnory.notion.connection": JSON.stringify({
        token: "ntn_persisted_across_reload_abcd",
        database_id: "db-restored",
      }),
    },
  });
  assert.equal(reloaded.elements.rememberCheckbox.checked, true);
  assert.equal(reloaded.elements.maskedTokenEl.textContent, "ntn_••••••••abcd");
  assert.equal(reloaded.elements.dbIdInput.value, "db-restored");
  assert.equal(reloaded.elements.tokenInput.value, "");
  assert.equal(reloaded.elements.deleteBtn.disabled, false);
});

test("notion test and sync routes require bearer auth and removed server-storage routes return 404", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = { DB: d1(db) };

  assert.equal((await request("/api/connect/notion/test", {
    method: "POST",
    body: JSON.stringify({ token: "ntn_abc" }),
  }, env)).status, 401);
  assert.equal((await request("/api/sync/notion", {
    method: "POST",
    body: JSON.stringify({ token: "ntn_abc", database_id: "db-1" }),
  }, env)).status, 401);

  const auth = { authorization: "Bearer alice", "content-type": "application/json" };
  assert.equal((await request("/api/connect/notion", {
    method: "POST",
    headers: auth,
    body: JSON.stringify({ token: "ntn_abc", database_id: "db-1" }),
  }, env)).status, 404);
  assert.equal((await request("/api/connect/status", { method: "GET", headers: auth }, env)).status, 404);
});

test("POST /api/connect/notion/test validates token and database without DB or CONNECTION_SECRET", async t => {
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };
  const calls = [];
  let nextResponse = () => Response.json({ name: "Itnory Bot", bot: { workspace_name: "Personal" } });
  const env = {
    // Intentionally no DB and no CONNECTION_SECRET
    fetch: async (url, options) => {
      calls.push({ url, method: options.method, headers: options.headers });
      return nextResponse(url, options);
    },
  };

  // Spy on console to verify token is never logged
  const logs = [];
  const origLog = console.log;
  const origError = console.error;
  const origWarn = console.warn;
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => logs.push(a.join(" "));
  console.warn = (...a) => logs.push(a.join(" "));
  t.after(() => {
    console.log = origLog;
    console.error = origError;
    console.warn = origWarn;
  });

  // Invalid request payloads fail with 400 before calling Notion
  for (const badBody of [
    "{",
    "",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ token: "" }),
    JSON.stringify({ token: "has space" }),
    JSON.stringify({ token: "ntn_ok", database_id: "bad\nid" }),
    JSON.stringify({ token: "ntn_ok", database_id: 12345 }),
  ]) {
    const res = await request("/api/connect/notion/test", {
      method: "POST",
      headers,
      body: badBody,
    }, env);
    assert.equal(res.status, 400);
    assert.equal(res.headers.get("cache-control"), "no-store");
  }
  assert.equal(calls.length, 0);

  // Valid token only -> GET /v1/users/me
  const token1 = "ntn_valid_user_check_secret_001";
  const res1 = await request("/api/connect/notion/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token1 }),
  }, env);
  assert.equal(res1.status, 200);
  assert.equal(res1.headers.get("cache-control"), "no-store");
  const json1 = await res1.json();
  assert.deepEqual(json1, {
    ok: true,
    valid: true,
    provider: "notion",
    bot_name: "Itnory Bot",
    workspace_name: "Personal",
  });
  assert.ok(!JSON.stringify(json1).includes(token1));
  assert.equal(calls[0].url, "https://api.notion.com/v1/users/me");
  assert.equal(calls[0].method, "GET");
  assert.equal(calls[0].headers.Authorization, `Bearer ${token1}`);
  assert.equal(calls[0].headers["Notion-Version"], "2022-06-28");

  // Valid token + database_id -> GET /v1/databases/:id
  nextResponse = () => Response.json({
    id: "db-123",
    title: [{ plain_text: "AMS Memories" }],
  });
  const res2 = await request("/api/connect/notion/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token1, database_id: "db-123" }),
  }, env);
  assert.equal(res2.status, 200);
  const json2 = await res2.json();
  assert.deepEqual(json2, {
    ok: true,
    valid: true,
    provider: "notion",
    database_id: "db-123",
    database_title: "AMS Memories",
  });
  assert.equal(calls[1].url, "https://api.notion.com/v1/databases/db-123");

  // Invalid Notion token (Notion 401) -> 200 { ok: false, valid: false, status: 401 } (distinct from Itnory 401)
  nextResponse = () => new Response(null, { status: 401 });
  const badToken = "ntn_revoked_token_999";
  const res3 = await request("/api/connect/notion/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: badToken, database_id: "db-123" }),
  }, env);
  assert.equal(res3.status, 200);
  const json3 = await res3.json();
  assert.equal(json3.ok, false);
  assert.equal(json3.valid, false);
  assert.equal(json3.status, 401);
  assert.ok(!JSON.stringify(json3).includes(badToken));

  // Database inaccessible (Notion 404 / 403)
  for (const code of [403, 404]) {
    nextResponse = () => new Response(null, { status: code });
    const res = await request("/api/connect/notion/test", {
      method: "POST",
      headers,
      body: JSON.stringify({ token: token1, database_id: "db-unshared" }),
    }, env);
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.ok, false);
    assert.equal(json.valid, false);
    assert.equal(json.status, code);
    assert.equal(json.database_id, "db-unshared");
  }

  // Upstream Notion 500 and network error -> 502
  nextResponse = () => new Response(null, { status: 500 });
  const res500 = await request("/api/connect/notion/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token1 }),
  }, env);
  assert.equal(res500.status, 502);

  nextResponse = () => { throw new Error(`network fail with ${token1}`); };
  const resNet = await request("/api/connect/notion/test", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token1 }),
  }, env);
  assert.equal(resNet.status, 502);
  const netJson = await resNet.json();
  assert.ok(!JSON.stringify(netJson).includes(token1));

  assert.equal(logs.length, 0);
});

test("POST /api/sync/notion uses per-request token without storing or logging it and enforces plaintext grants", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());

  const notionCalls = [];
  let pageSeq = 0;
  const mockFetch = async (url, options) => {
    notionCalls.push({ url, ...options, body: options.body && JSON.parse(options.body) });
    pageSeq += 1;
    return Response.json({ id: `notion-page-${pageSeq}` });
  };

  // No CONNECTION_SECRET needed
  const env = { DB: d1(db), fetch: mockFetch };
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };

  const logs = [];
  const origLog = console.log;
  const origError = console.error;
  const origWarn = console.warn;
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => logs.push(a.join(" "));
  console.warn = (...a) => logs.push(a.join(" "));
  t.after(() => {
    console.log = origLog;
    console.error = origError;
    console.warn = origWarn;
  });

  // Create one sealed record, one forgotten sealed record, and one assist plaintext record
  const sealedRec = await (await request("/records", {
    method: "POST",
    headers,
    body: JSON.stringify({
      profile: "sealed",
      ciphertext: "aes256gcm-ciphertext-blob",
      provenance: { source: "agent-test" },
    }),
  }, env)).json();

  const forgottenRec = await (await request("/records", {
    method: "POST",
    headers,
    body: JSON.stringify({
      profile: "sealed",
      ciphertext: "to-be-forgotten",
      provenance: { source: "agent-test" },
    }),
  }, env)).json();
  assert.equal((await request(`/records/${forgottenRec.id}`, { method: "DELETE", headers }, env)).status, 200);

  assert.equal((await request("/grants", {
    method: "POST",
    headers,
    body: JSON.stringify({ kind: "assist", grantee: "assistant", scope: "all" }),
  }, env)).status, 201);

  const assistRec = await (await request("/records", {
    method: "POST",
    headers,
    body: JSON.stringify({
      profile: "assist",
      content: "Plaintext project preference",
      provenance: { source: "agent-test" },
    }),
  }, env)).json();

  // First sync: per-request token & database_id in body
  const token1 = "ntn_per_request_sync_token_abc";
  const sync1Res = await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token1, database_id: "db-live-1" }),
  }, env);
  assert.equal(sync1Res.status, 200);
  assert.equal(sync1Res.headers.get("cache-control"), "no-store");
  const sync1 = await sync1Res.json();
  assert.equal(sync1.ok, true);
  assert.equal(sync1.database_id, "db-live-1");
  assert.equal(sync1.pushed, 1);
  assert.equal(sync1.results.length, 1);
  assert.equal(sync1.results[0].record_id, sealedRec.id);
  assert.equal(sync1.results[0].page_id, "notion-page-1");
  assert.equal(sync1.results[0].profile, "sealed");
  assert.deepEqual(sync1.skipped, [
    { record_id: assistRec.id, reason: "active connector_plaintext grant required" },
  ]);
  assert.ok(!JSON.stringify(sync1).includes(token1));

  // Verify exact Notion API call (per-request token used, ciphertext sent, no plaintext sent)
  assert.equal(notionCalls.length, 1);
  assert.equal(notionCalls[0].url, "https://api.notion.com/v1/pages");
  assert.equal(notionCalls[0].method, "POST");
  assert.equal(notionCalls[0].headers.Authorization, `Bearer ${token1}`);
  assert.equal(notionCalls[0].headers["Notion-Version"], "2022-06-28");
  assert.deepEqual(notionCalls[0].body.parent, { database_id: "db-live-1" });
  assert.equal(notionCalls[0].body.properties["AMS ID"].title[0].text.content, sealedRec.id);
  assert.equal(notionCalls[0].body.properties.profile.select.name, "sealed");
  const pushedBody1 = JSON.parse(notionCalls[0].body.children[0].paragraph.rich_text[0].text.content);
  assert.equal(pushedBody1.ciphertext, "aes256gcm-ciphertext-blob");
  assert.equal(pushedBody1.content, null);

  // Grant explicit connector_plaintext permission for Notion scoped to assistRec
  const ptGrant = await (await request("/grants", {
    method: "POST",
    headers,
    body: JSON.stringify({
      kind: "connector_plaintext",
      grantee: "notion",
      scope: [assistRec.id],
    }),
  }, env)).json();

  // Second sync with rotated token + databaseId alias + selective record_ids
  const token2 = "ntn_rotated_sync_token_xyz";
  const sync2Res = await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({
      token: token2,
      databaseId: "db-live-2",
      record_ids: [assistRec.id, "non-existent-id"],
    }),
  }, env);
  assert.equal(sync2Res.status, 200);
  const sync2 = await sync2Res.json();
  assert.equal(sync2.database_id, "db-live-2");
  assert.equal(sync2.pushed, 1);
  assert.equal(sync2.results[0].record_id, assistRec.id);
  assert.equal(sync2.results[0].profile, "assist");
  assert.deepEqual(sync2.skipped, [
    { record_id: "non-existent-id", reason: "not found or inactive" },
  ]);
  assert.equal(notionCalls.length, 2);
  assert.equal(notionCalls[1].headers.Authorization, `Bearer ${token2}`);
  assert.deepEqual(notionCalls[1].body.parent, { database_id: "db-live-2" });
  const pushedBody2 = JSON.parse(notionCalls[1].body.children[0].paragraph.rich_text[0].text.content);
  assert.equal(pushedBody2.content, "Plaintext project preference");

  // Exposure logged for plaintext push without storing token
  const exposures = db.prepare("SELECT data FROM ams_exposures WHERE record_id = ?").all(assistRec.id)
    .map(r => JSON.parse(r.data));
  assert.ok(exposures.some(e => e.kind === "connector-sync-plaintext" && e.grantee === "notion"));

  // Revoking the grant blocks plaintext sync again
  assert.equal((await request(`/grants/${ptGrant.id}`, { method: "DELETE", headers }, env)).status, 200);
  const sync3 = await (await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: token2, database_id: "db-live-2", record_ids: [assistRec.id] }),
  }, env)).json();
  assert.equal(sync3.pushed, 0);
  assert.deepEqual(sync3.skipped, [
    { record_id: assistRec.id, reason: "active connector_plaintext grant required" },
  ]);
  assert.equal(notionCalls.length, 2);

  // Verify no itnory_connections table exists and neither token was persisted or logged anywhere
  const connTables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='itnory_connections'",
  ).all();
  assert.equal(connTables.length, 0);
  const dbDump = allDatabaseStrings(db);
  assert.ok(!dbDump.includes(token1));
  assert.ok(!dbDump.includes(token2));
  assert.equal(logs.length, 0);
});

test("POST /api/sync/notion validates input, requires DB, and redacts token on upstream failures", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const DB = d1(db);
  const headers = { authorization: "Bearer alice", "content-type": "application/json" };

  assert.equal((await request("/records", {
    method: "POST",
    headers,
    body: JSON.stringify({ ciphertext: "enc", provenance: { source: "test" } }),
  }, { DB })).status, 201);

  // Missing DB returns 503
  assert.equal((await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: "ntn_ok", database_id: "db-1" }),
  }, {})).status, 503);

  // Invalid payloads return 400
  for (const badBody of [
    "",
    "{",
    "[]",
    JSON.stringify({}),
    JSON.stringify({ token: "ntn_ok" }),
    JSON.stringify({ database_id: "db-1" }),
    JSON.stringify({ token: "has space", database_id: "db-1" }),
    JSON.stringify({ token: "ntn_ok", database_id: "db\n1" }),
    JSON.stringify({ token: "ntn_ok", database_id: "db-1", record_ids: "not-an-array" }),
    JSON.stringify({ token: "ntn_ok", database_id: "db-1", record_ids: [""] }),
  ]) {
    const res = await request("/api/sync/notion", {
      method: "POST",
      headers,
      body: badBody,
    }, { DB });
    assert.equal(res.status, 400);
  }

  // Upstream Notion HTTP error surfaces as 502 without leaking token
  const secretTok = "ntn_err_secret_token_777";
  const upstreamFailRes = await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: secretTok, database_id: "db-err" }),
  }, {
    DB,
    fetch: async () => new Response(null, { status: 403 }),
  });
  assert.equal(upstreamFailRes.status, 502);
  const upstreamJson = await upstreamFailRes.json();
  assert.match(upstreamJson.error, /403/);
  assert.ok(!JSON.stringify(upstreamJson).includes(secretTok));

  // Even if a fetch error message contains the token, it is redacted from the response
  const thrownRes = await request("/api/sync/notion", {
    method: "POST",
    headers,
    body: JSON.stringify({ token: secretTok, database_id: "db-err" }),
  }, {
    DB,
    fetch: async () => { throw new Error(`connection refused for ${secretTok}`); },
  });
  assert.equal(thrownRes.status, 502);
  const thrownJson = await thrownRes.json();
  assert.ok(!JSON.stringify(thrownJson).includes(secretTok));
  assert.match(thrownJson.error, /\[redacted\]/);
});
