// Tests for the waitlist invite flow (deploy/cloudflare/invites.mjs):
// admin auth via env.ADMIN_TOKEN, waitlist listing, invite issuance
// into D1, single-use + expiring redemption, and the $100 beta credit
// granted through src/metering.mjs. Runs against the same node:sqlite
// D1 fake shape as worker.test.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import vm from "node:vm";
import worker from "../deploy/cloudflare/worker.mjs";
import { Invites, InviteError, safeEqual,
  INVITE_TTL_MS, MIN_TTL_MS, MAX_TTL_MS } from "../deploy/cloudflare/invites.mjs";
import { Metering, BETA_CREDIT_MICROS } from "../src/metering.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";

// D1 binding fake over node:sqlite. Real D1 reports write counts at
// meta.changes and rows at .results; node:sqlite reports .changes and
// returns rows directly, so the fake wraps them into the D1 shape.
function d1(db) {
  return { prepare(sql) {
    const stmt = db.prepare(sql);
    return {
      run: () => ({ meta: { changes: stmt.run().changes } }),
      all: () => ({ results: stmt.all() }),
      bind: (...args) => ({
        run: () => ({ meta: { changes: stmt.run(...args).changes } }),
        all: () => ({ results: stmt.all(...args) }),
      }),
    };
  }};
}

function request(path, init, env) {
  return worker.fetch(new Request("https://example.org" + path, init), env);
}

const ADMIN = "test-admin-token-9f8e7d";
const adminHeaders = { authorization: `Bearer ${ADMIN}`,
  "content-type": "application/json" };

function adminEnv(db) {
  return { DB: d1(db), ADMIN_TOKEN: ADMIN };
}

async function joinWaitlist(env, email) {
  const res = await request("/api/waitlist", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email }),
  }, env);
  assert.equal(res.status, 200);
}

async function issue(env, email, extra = {}) {
  return request("/api/admin/invites", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ email, ...extra }),
  }, env);
}

const CODE_RE = /^([A-HJKMNP-TV-Z2-9]{4}-){3}[A-HJKMNP-TV-Z2-9]{4}$/;

// --- safeEqual ---

test("safeEqual compares secrets via fixed-length digest comparison", async () => {
  assert.equal(await safeEqual("abc", "abc"), true);
  assert.equal(await safeEqual("abc", "abd"), false);
  assert.equal(await safeEqual("abc", "abcd"), false);
  assert.equal(await safeEqual("", ""), true);
  assert.equal(await safeEqual("", "a"), false);
  assert.equal(await safeEqual(null, "a"), false);
  assert.equal(await safeEqual("a", undefined), false);
  assert.equal(await safeEqual(42, 42), false);
  // Long secrets compare correctly too (digest path, not length-bound).
  const long = "x".repeat(1000);
  assert.equal(await safeEqual(long, long), true);
  assert.equal(await safeEqual(long, long + "y"), false);
});

// --- Invites class, injectable clock and randomness ---

const fakeClock = (start = "2026-12-27T00:00:00.000Z") => {
  let t = Date.parse(start);
  return { now: () => t, advance: ms => { t += ms; },
    set: iso => { t = Date.parse(iso); } };
};

const fixedRandom = byte => n => new Uint8Array(n).fill(byte);

// Every random draw returns one distinct byte value, so successive
// codes and owner ids differ: draw k yields alphabet[k] characters.
const countingRandom = () => {
  let k = 0;
  return n => new Uint8Array(n).fill(k++);
};

test("invite codes normalize case, spaces, and missing hyphens", () => {
  assert.equal(Invites.normalizeCode("abcd-efgh-ijkl-mnop"),
    "ABCD-EFGH-IJKL-MNOP");
  assert.equal(Invites.normalizeCode("ABCDEFGHIJKLMNOP"),
    "ABCD-EFGH-IJKL-MNOP");
  assert.equal(Invites.normalizeCode("  abcd efgh "), "ABCD-EFGH");
  assert.equal(Invites.normalizeCode(""), "");
  assert.equal(Invites.normalizeCode(null), "");
  assert.equal(Invites.normalizeCode(42), "");
});

test("Invites issues deterministic codes with injected randomness", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const invites = await new Invites(d1(db), { random: fixedRandom(7) }).init();
  await invites.db.prepare(
    "INSERT INTO itnory_waitlist (email) VALUES (?)").bind("a@b.co").run();
  const invite = await invites.issue("A@B.CO");
  // byte 7 -> alphabet[7] = "H".
  assert.equal(invite.code, "HHHH-HHHH-HHHH-HHHH");
  assert.equal(invite.email, "a@b.co");
  assert.match(invite.code, CODE_RE);
});

test("Invites validates issue input and waitlist membership", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const invites = await new Invites(d1(db), { random: fixedRandom(7) }).init();
  await assert.rejects(invites.issue(""), /Valid email required/);
  await assert.rejects(invites.issue(null), /Valid email required/);
  await assert.rejects(invites.issue("not-on-list@example.org"),
    /email not on waitlist/);
  await invites.db.prepare(
    "INSERT INTO itnory_waitlist (email) VALUES (?)")
    .bind("a@b.co").run();
  for (const ttlMs of [0, -1, MIN_TTL_MS - 1, MAX_TTL_MS + 1, 1.5, "x", NaN])
    await assert.rejects(invites.issue("a@b.co", { ttlMs }),
      e => e instanceof InviteError && e.status === 400 &&
        /ttlMs must be an integer/.test(e.message));
  const ok = await invites.issue("a@b.co", { ttlMs: MIN_TTL_MS });
  assert.equal(Date.parse(ok.expires_at) - Date.parse(ok.created_at),
    MIN_TTL_MS);
});

test("Invites redemption is single-use, expiring, and email-bound", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const clock = fakeClock();
  const invites = await new Invites(d1(db), {
    now: clock.now, random: countingRandom(),
  }).init();
  await invites.db.prepare(
    "INSERT INTO itnory_waitlist (email) VALUES (?)")
    .bind("a@b.co").run();
  const invite = await invites.issue("a@b.co");

  // Wrong email does not consume the code.
  await assert.rejects(invites.redeem(invite.code, "other@b.co"),
    e => e.status === 400 && /email does not match/.test(e.message));
  // Unknown and malformed codes are rejected.
  await assert.rejects(invites.redeem("ZZZZ-ZZZZ-ZZZZ-ZZZZ", "a@b.co"),
    e => e.status === 400 && /invalid invite code/.test(e.message));
  await assert.rejects(invites.redeem("", "a@b.co"), e => e.status === 400);
  await assert.rejects(invites.redeem(invite.code, ""), e => e.status === 400);

  // Just before expiry the code still redeems; input is normalized.
  clock.advance(INVITE_TTL_MS - 1000);
  const redemption = await invites.redeem(
    invite.code.toLowerCase().replace(/-/g, ""), " A@B.CO ");
  assert.equal(redemption.email, "a@b.co");
  assert.match(redemption.owner, /^itnory_[0-9a-f]{32}$/);
  // Draw sequence: code used byte 0, owner used byte 1.
  assert.equal(redemption.owner, "itnory_" + "01".repeat(16));

  // Second redemption of the same code conflicts.
  await assert.rejects(invites.redeem(invite.code, "a@b.co"),
    e => e.status === 409 && /already redeemed/.test(e.message));

  // A fresh code expired by the clock is rejected with 410.
  const invite2 = await invites.issue("a@b.co");
  assert.notEqual(invite2.code, invite.code);
  clock.advance(INVITE_TTL_MS);
  await assert.rejects(invites.redeem(invite2.code, "a@b.co"),
    e => e.status === 410 && /expired/.test(e.message));
});

test("re-issuing an invite replaces the previous unredeemed code", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const invites = await new Invites(d1(db), { random: countingRandom() }).init();
  await invites.db.prepare(
    "INSERT INTO itnory_waitlist (email) VALUES (?)")
    .bind("a@b.co").run();
  const first = await invites.issue("a@b.co");
  const second = await invites.issue("a@b.co");
  assert.notEqual(first.code, second.code);
  // The first code was deleted, not merely superseded.
  await assert.rejects(invites.redeem(first.code, "a@b.co"),
    e => e.status === 400 && /invalid invite code/.test(e.message));
  const redemption = await invites.redeem(second.code, "a@b.co");
  assert.equal(redemption.code, second.code);
  // Redeemed rows stay for audit: a third issue keeps the redeemed row
  // and adds a fresh active code.
  const third = await invites.issue("a@b.co");
  const rows = db.prepare(
    "SELECT code, redeemed_at FROM itnory_invites").all();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(r => r.code === second.code).redeemed_at !== null, true);
  assert.equal(rows.find(r => r.code === third.code).redeemed_at, null);
  await assert.rejects(invites.redeem(second.code, "a@b.co"),
    e => e.status === 409);
});

// --- Worker routes ---

test("admin routes require a configured ADMIN_TOKEN and matching bearer", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());

  // Not configured: 401, indistinguishable from a wrong token, so the
  // response reveals nothing about deployment configuration state.
  assert.equal((await request("/api/admin/waitlist", {},
    { DB: d1(db) })).status, 401);
  assert.equal((await request("/api/admin/waitlist", {},
    { DB: d1(db), ADMIN_TOKEN: "" })).status, 401);
  assert.equal((await request("/api/admin/waitlist", {},
    { DB: d1(db), ADMIN_TOKEN: "   " })).status, 401);
  assert.equal((await request("/api/admin/waitlist", {
    headers: { authorization: `Bearer ${ADMIN}` },
  }, { DB: d1(db) })).status, 401);

  const env = adminEnv(db);
  for (const headers of [{}, { authorization: "Bearer wrong" },
      { authorization: "Bearer " }, { authorization: "Basic x" }]) {
    const res = await request("/api/admin/waitlist", { headers }, env);
    assert.equal(res.status, 401, JSON.stringify(headers));
    assert.ok(!(await res.text()).includes(ADMIN));
  }
  // The bearer is trimmed before comparison, like the owner stub.
  assert.equal((await request("/api/admin/waitlist", {
    headers: { authorization: `Bearer  ${ADMIN}` },
  }, env)).status, 200);

  // Unknown admin paths are 404 once authorized.
  assert.equal((await request("/api/admin/invites", {
    headers: adminHeaders,
  }, env)).status, 404);
  assert.equal((await request("/api/admin/nope", {
    headers: adminHeaders,
  }, env)).status, 404);

  // Storage missing: 503 on both admin and redeem routes.
  assert.equal((await request("/api/admin/waitlist", {
    headers: adminHeaders,
  }, { ADMIN_TOKEN: ADMIN })).status, 503);
  assert.equal((await request("/api/invites/redeem", {
    method: "POST", body: JSON.stringify({ code: "x", email: "a@b.co" }),
  }, { ADMIN_TOKEN: ADMIN })).status, 503);
});

test("admin lists the waitlist and issues D1-backed invite codes", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "First@Example.org");
  await joinWaitlist(env, "second@example.org");

  let res = await request("/api/admin/waitlist", { headers: adminHeaders }, env);
  assert.equal(res.status, 200);
  let body = await res.json();
  assert.deepEqual(body.waitlist.map(e => e.email),
    ["first@example.org", "second@example.org"]);
  assert.ok(body.waitlist.every(e => e.invite === null && e.created_at));

  // Issue validation.
  for (const bad of [{}, { email: 12 }, { email: "ghost@example.org" },
      { email: "first@example.org", ttlMs: 1000 },
      { email: "first@example.org", ttlMs: "14d" }]) {
    res = await request("/api/admin/invites", {
      method: "POST", headers: adminHeaders, body: JSON.stringify(bad),
    }, env);
    assert.equal(res.status, 400, JSON.stringify(bad));
  }
  assert.equal((await request("/api/admin/invites", {
    method: "POST", headers: adminHeaders, body: "{",
  }, env)).status, 400);
  assert.equal((await request("/api/admin/invites", {
    method: "POST", headers: adminHeaders, body: "[]",
  }, env)).status, 400);

  // Issue for a waitlisted email, JSON and form-encoded alike.
  res = await issue(env, "first@example.org");
  assert.equal(res.status, 201);
  const invite = await res.json();
  assert.match(invite.code, CODE_RE);
  assert.equal(invite.email, "first@example.org");
  assert.equal(Date.parse(invite.expires_at) - Date.parse(invite.created_at),
    INVITE_TTL_MS);

  const form = new FormData();
  form.set("email", "second@example.org");
  form.set("ttlMs", String(MIN_TTL_MS));
  res = await request("/api/admin/invites", {
    method: "POST",
    headers: { authorization: `Bearer ${ADMIN}` },
    body: form,
  }, env);
  assert.equal(res.status, 201);
  const invite2 = await res.json();
  assert.equal(Date.parse(invite2.expires_at) - Date.parse(invite2.created_at),
    MIN_TTL_MS);

  // Rows landed in D1.
  const rows = db.prepare(
    "SELECT code, email, expires_at, redeemed_at FROM itnory_invites").all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.redeemed_at === null));

  // The admin waitlist view now shows each email's invite.
  body = await (await request("/api/admin/waitlist",
    { headers: adminHeaders }, env)).json();
  const first = body.waitlist.find(e => e.email === "first@example.org");
  assert.equal(first.invite.code, invite.code);
  assert.equal(first.invite.redeemed_at, null);
  assert.equal(body.waitlist.find(e => e.email === "second@example.org")
    .invite.code, invite2.code);

  // No admin token material in any response.
  assert.ok(!JSON.stringify(body).includes(ADMIN));
});

test("redeem consumes the code once and grants the $100 beta credit", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "invitee@example.org");
  const invite = await (await issue(env, "invitee@example.org")).json();

  const redeem = body => request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  }, env);

  // Malformed requests.
  for (const bad of ["{", "[]", JSON.stringify({}),
      JSON.stringify({ code: 42, email: "invitee@example.org" }),
      JSON.stringify({ code: invite.code }),
      JSON.stringify({ code: "ZZZZ-ZZZZ-ZZZZ-ZZZZ", email: "invitee@example.org" })]) {
    const res = await redeem(bad);
    assert.equal(res.status, 400, bad);
  }

  // Wrong email: rejected without consuming the code.
  let res = await redeem({ code: invite.code, email: "other@example.org" });
  assert.equal(res.status, 400);
  assert.match((await res.json()).error, /email does not match/);

  // Successful redemption: normalized code input, matching email.
  res = await redeem({
    code: invite.code.toLowerCase().replace(/-/g, ""),
    email: " Invitee@Example.org ",
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.ok, true);
  assert.match(body.access_token, /^itnory_[0-9a-f]{32}$/);
  assert.equal(body.email, "invitee@example.org");
  assert.equal(body.credit_usd, 100);
  assert.equal(body.credit_micros, BETA_CREDIT_MICROS);
  assert.ok(body.credit_expires_at > body.redeemed_at);

  // The invite row records the redemption and the owner it was minted for.
  const row = db.prepare(
    "SELECT redeemed_at, redeemed_by FROM itnory_invites WHERE code = ?")
    .all(invite.code)[0];
  assert.ok(row.redeemed_at);
  assert.equal(row.redeemed_by, body.access_token);

  // Metering integration: the new owner holds exactly the $100 beta grant.
  const metering = await new Metering(d1Driver(env.DB)).init();
  const balance = await metering.balance(body.access_token);
  assert.equal(balance.credit_micros, BETA_CREDIT_MICROS);
  assert.equal(balance.credit_usd, 100);
  const ledger = await metering.listLedger(body.access_token);
  assert.equal(ledger.length, 1);
  assert.equal(ledger[0].kind, "beta_grant");
  assert.equal(ledger[0].amount_micros, BETA_CREDIT_MICROS);

  // Single-use: a second redemption conflicts and grants nothing more.
  res = await redeem({ code: invite.code, email: "invitee@example.org" });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already redeemed/);
  assert.equal((await metering.listLedger(body.access_token)).length, 1);
  assert.equal((await metering.balance(body.access_token)).credit_usd, 100);

  // The admin view shows the redemption but never the owner token.
  const adminView = await (await request("/api/admin/waitlist",
    { headers: adminHeaders }, env)).json();
  const entry = adminView.waitlist.find(e => e.email === "invitee@example.org");
  assert.ok(entry.invite.redeemed_at);
  assert.ok(!JSON.stringify(adminView).includes(body.access_token));
});

test("redeem rejects expired codes and never double-grants", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "late@example.org");
  const invite = await (await issue(env, "late@example.org")).json();

  // Force expiry the way time would: move expires_at into the past.
  db.prepare("UPDATE itnory_invites SET expires_at = ? WHERE code = ?")
    .run("2020-01-01T00:00:00.000Z", invite.code);
  const res = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: invite.code, email: "late@example.org" }),
  }, env);
  assert.equal(res.status, 410);
  assert.match((await res.json()).error, /expired/);

  // The expired code was not consumed and granted nothing. A 410 must
  // not even initialize metering: no ledger table means no grant was
  // possible.
  const row = db.prepare(
    "SELECT redeemed_at FROM itnory_invites WHERE code = ?").all(invite.code)[0];
  assert.equal(row.redeemed_at, null);
  const ledgerTable = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='ams_ledger'")
    .all();
  assert.equal(ledgerTable.length, 0);
});

test("redeem accepts form-encoded posts from the landing page", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "form@example.org");
  const invite = await (await issue(env, "form@example.org")).json();
  const form = new FormData();
  form.set("code", invite.code);
  form.set("email", "form@example.org");
  const res = await request("/api/invites/redeem", { method: "POST", body: form }, env);
  assert.equal(res.status, 200);
  assert.equal((await res.json()).credit_usd, 100);
});

test("unexpected storage failures return a generic 500 without internals", async () => {
  const broken = { prepare() { throw new Error("sqlite: secret internals"); } };
  const env = { DB: broken, ADMIN_TOKEN: ADMIN };
  let res = await request("/api/admin/waitlist", { headers: adminHeaders }, env);
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "Internal error" });
  res = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: "AAAA-AAAA-AAAA-AAAA", email: "a@b.co" }),
  }, env);
  assert.equal(res.status, 500);
  const text = await res.text();
  assert.ok(!text.includes("secret internals"));
});

// --- Landing page invite UI ---

function runInviteScript(html, { fetchImpl } = {}) {
  const match = /<script id="invite-script">([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match, "landing HTML must contain the invite <script>");
  const text = JSON.parse(/const text = (\{.*?\});/.exec(match[1])[1]);

  const makeEl = (extra = {}) => {
    const listeners = new Map();
    return {
      value: "", textContent: "", disabled: false, hidden: false,
      resetCalled: false,
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      async trigger(type, event = {}) {
        const ev = { preventDefault() {}, ...event };
        for (const fn of listeners.get(type) ?? []) await fn(ev);
      },
      reset() { this.resetCalled = true; },
      ...extra,
    };
  };

  const button = makeEl();
  const emailInput = makeEl();
  const codeInput = makeEl();
  const form = makeEl({
    action: "https://example.org/api/invites/redeem",
    elements: { email: emailInput, code: codeInput },
    querySelector: () => button,
  });
  const output = makeEl();
  const tokenBox = makeEl({ hidden: true });
  const tokenEl = makeEl();
  const byId = {
    "invite-form": form,
    "invite-output": output,
    "invite-token-box": tokenBox,
    "invite-token": tokenEl,
  };
  const context = vm.createContext({
    document: { getElementById: id => byId[id] ?? null },
    fetch: fetchImpl ?? (async () => { throw new Error("unexpected fetch"); }),
  });
  vm.runInContext(match[1], context);
  return { text, form, button, emailInput, codeInput, output, tokenBox, tokenEl };
}

test("landing renders the invite code UI in Korean and English", async () => {
  const cases = [
    ["ko", ["초대 코드가 있으신가요?", "대기 명단에 등록한 이메일과 받은 초대 코드",
      "베타 크레딧 $100", "대기 명단 이메일", "초대 코드 사용하기",
      "초대 코드를 확인하는 중…", "가입이 완료됐어요", "Itnory 액세스 토큰 (Bearer)",
      "초대 코드를 확인해 주세요.", "만료됐어요", "이미 사용된 초대 코드예요",
      "일치하지 않아요", "잠시 후 다시 시도해 주세요", "원시 JSON으로 표시돼요",
      "이미 가입된 계정이에요"]],
    ["en", ["Have an invite code?", "the email you joined the waitlist with",
      "$100 in beta credit", "Waitlist email", "Redeem invite code",
      "Checking your invite code…", "$100 in beta credit has been added",
      "Itnory access token (Bearer)", "Please check your invite code.",
      "has expired", "already been used", "match the one on the waitlist",
      "Please try again", "raw JSON", "already exists"]],
  ];
  for (const [lang, terms] of cases) {
    const page = await request(`/?lang=${lang}`);
    assert.equal(page.headers.get("content-language"), lang);
    const html = await page.text();
    for (const term of terms) assert.ok(html.includes(term), `${lang}: ${term}`);
    for (const marker of [
      'id="invite-form"', 'action="/api/invites/redeem"', 'name="email"',
      'name="code"', 'id="invite-output"', 'id="invite-token-box"',
      'id="invite-token"', 'id="invite-script"', "<noscript>",
      'placeholder="XXXX-XXXX-XXXX-XXXX"', "ERROR_TEXT", "access_token",
    ]) {
      assert.ok(html.includes(marker), `${lang}: ${marker}`);
    }
    // The waitlist form stays the first form on the page.
    assert.ok(html.indexOf('action="/api/waitlist"') < html.indexOf('id="invite-form"'));
    assert.ok(html.indexOf('id="invite-form"') < html.indexOf('id="edgeever-form"'));
  }
});

test("landing invite script redeems a code and shows the access token once", async () => {
  for (const lang of ["ko", "en"]) {
    const html = await (await request(`/?lang=${lang}`)).text();
    const calls = [];
    const env = runInviteScript(html, {
      fetchImpl: async (url, init) => {
        calls.push({ url, init });
        return Response.json({ ok: true,
          access_token: "itnory_deadbeef".padEnd(39, "0"),
          credit_usd: 100, credit_granted: true });
      },
    });
    const { text, form, button, emailInput, codeInput,
      output, tokenBox, tokenEl } = env;

    emailInput.value = "user@example.org";
    codeInput.value = "aaaa-bbbb-cccc-dddd";
    await form.trigger("submit");

    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "https://example.org/api/invites/redeem");
    assert.equal(calls[0].init.method, "POST");
    assert.equal(calls[0].init.headers["content-type"], "application/json");
    assert.deepEqual(JSON.parse(calls[0].init.body),
      { email: "user@example.org", code: "aaaa-bbbb-cccc-dddd" });

    assert.equal(output.textContent, text.success);
    assert.equal(tokenEl.textContent, "itnory_deadbeef".padEnd(39, "0"));
    assert.equal(tokenBox.hidden, false);
    assert.equal(form.resetCalled, true);
    assert.equal(button.disabled, false);
  }
});

test("landing invite script maps server rejections to localized copy", async () => {
  for (const lang of ["ko", "en"]) {
    const html = await (await request(`/?lang=${lang}`)).text();

    const run = async response => {
      const env = runInviteScript(html, { fetchImpl: async () => response });
      env.emailInput.value = "user@example.org";
      env.codeInput.value = "AAAA-BBBB-CCCC-DDDD";
      await env.form.trigger("submit");
      return env;
    };

    let env = await run(Response.json({ error: "invite code expired" },
      { status: 410 }));
    assert.equal(env.output.textContent, env.text.expired, lang);
    assert.equal(env.tokenBox.hidden, true, lang);

    env = await run(Response.json({ error: "invite code already redeemed" },
      { status: 409 }));
    assert.equal(env.output.textContent, env.text.used, lang);

    env = await run(Response.json({ error: "email does not match invite" },
      { status: 400 }));
    assert.equal(env.output.textContent, env.text.emailMismatch, lang);

    env = await run(Response.json({ error: "invalid invite code" },
      { status: 400 }));
    assert.equal(env.output.textContent, env.text.invalid, lang);

    // Unknown 400 errors fall back to the generic invalid message.
    env = await run(Response.json({ error: "something odd" }, { status: 400 }));
    assert.equal(env.output.textContent, env.text.invalid, lang);

    // Server errors and network failures show the failure copy.
    env = await run(Response.json({ error: "Internal error" }, { status: 500 }));
    assert.equal(env.output.textContent, env.text.failure, lang);

    env = runInviteScript(html, { fetchImpl: async () => {
      throw new Error("network down");
    } });
    env.emailInput.value = "user@example.org";
    env.codeInput.value = "AAAA-BBBB-CCCC-DDDD";
    await env.form.trigger("submit");
    assert.equal(env.output.textContent, env.text.failure, lang);
    assert.equal(env.tokenBox.hidden, true, lang);
    assert.equal(env.button.disabled, false, lang);
  }
});

test("landing invite script shows the existing-account copy when no new credit was granted", async () => {
  for (const lang of ["ko", "en"]) {
    const html = await (await request(`/?lang=${lang}`)).text();
    const env = runInviteScript(html, {
      fetchImpl: async () => Response.json({ ok: true,
        access_token: "itnory_existing_token_0000000000",
        credit_granted: false, credit_usd: 100 }),
    });
    env.emailInput.value = "user@example.org";
    env.codeInput.value = "AAAA-BBBB-CCCC-DDDD";
    await env.form.trigger("submit");
    assert.equal(env.output.textContent, env.text.successExisting, lang);
    assert.equal(env.tokenEl.textContent, "itnory_existing_token_0000000000");
    assert.equal(env.tokenBox.hidden, false, lang);
  }
});

// --- Review-round regression tests: atomicity, races, account binding ---

test("claim UPDATE carries both guards and the race branch re-diagnoses", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "racer@example.org");
  const invite = await (await issue(env, "racer@example.org")).json();

  // Simulate a concurrent winner: the claim UPDATE reports 0 changes
  // because another request claimed the row first (written directly
  // here to stand in for that winner).
  const sqlSeen = [];
  const inner = d1(db);
  const racingDb = { prepare(sql) {
    sqlSeen.push(sql);
    const stmt = inner.prepare(sql);
    if (/^UPDATE itnory_invites SET redeemed_at/.test(sql)) {
      return { bind: (...args) => ({
        run: () => {
          db.prepare(
            "UPDATE itnory_invites SET redeemed_at = ?, redeemed_by = ? WHERE code = ?")
            .run(new Date().toISOString(), "itnory_winner", args[2]);
          return { meta: { changes: 0 } };
        },
        all: () => stmt.bind(...args).all(),
      })};
    }
    return stmt;
  }};

  const res = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: invite.code, email: "racer@example.org" }),
  }, { DB: racingDb, ADMIN_TOKEN: ADMIN });
  assert.equal(res.status, 409);
  assert.match((await res.json()).error, /already redeemed/);

  // The single-use and expiry guards must live in the claim statement
  // itself: removing them leaves every pre-SELECT-based test green, so
  // this assertion is the mutation tripwire for the core invariant.
  const claim = sqlSeen.find(s => /^UPDATE itnory_invites SET redeemed_at/.test(s));
  assert.ok(claim, "claim UPDATE was issued");
  assert.match(claim, /WHERE code = \? AND redeemed_at IS NULL AND expires_at > \?/);

  // The winner's claim stands; the loser's minted owner was discarded.
  const row = db.prepare("SELECT redeemed_by FROM itnory_invites WHERE code = ?")
    .all(invite.code)[0];
  assert.equal(row.redeemed_by, "itnory_winner");
});

test("concurrent redeems of one code yield exactly one success and one grant", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "concur@example.org");
  const invite = await (await issue(env, "concur@example.org")).json();

  const redeemOnce = () => request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: invite.code, email: "concur@example.org" }),
  }, env);
  const [r1, r2] = await Promise.all([redeemOnce(), redeemOnce()]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 409]);

  const ledger = db.prepare("SELECT data FROM ams_ledger").all()
    .map(r => JSON.parse(r.data));
  assert.equal(ledger.filter(e => e.kind === "beta_grant").length, 1);
});

test("a re-issued code redeems into the same email-bound account without double credit", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "again@example.org");
  const redeemWith = code => request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, email: "again@example.org" }),
  }, env);

  const first = await (await issue(env, "again@example.org")).json();
  const r1 = await redeemWith(first.code);
  assert.equal(r1.status, 200);
  const b1 = await r1.json();
  assert.equal(b1.credit_granted, true);

  // Admin re-issues after redemption; the new code must not mint a new
  // account or a second $100 grant.
  const second = await (await issue(env, "again@example.org")).json();
  assert.notEqual(second.code, first.code);
  const r2 = await redeemWith(second.code);
  assert.equal(r2.status, 200);
  const b2 = await r2.json();
  assert.equal(b2.access_token, b1.access_token);
  assert.equal(b2.credit_granted, false);
  assert.equal(b2.credit_usd, 100);

  const metering = await new Metering(d1Driver(env.DB)).init();
  assert.equal((await metering.listLedger(b1.access_token)).length, 1);
  assert.equal((await metering.balance(b1.access_token)).credit_usd, 100);
  const rows = db.prepare(
    "SELECT code, redeemed_by FROM itnory_invites").all();
  assert.equal(rows.length, 2);
  assert.ok(rows.every(r => r.redeemed_by === b1.access_token));
});

test("an admin re-issue recovers an account whose grant never ran", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "stuck@example.org");
  const first = await (await issue(env, "stuck@example.org")).json();

  // Simulate the failure window between claim and grant: the code was
  // claimed (class-level redeem persists redeemed_by) but the credit
  // grant never ran.
  const direct = await new Invites(env.DB).init();
  const stuck = await direct.redeem(first.code, "stuck@example.org");
  const metering = await new Metering(d1Driver(env.DB)).init();
  assert.equal((await metering.listLedger(stuck.owner)).length, 0);

  // The burned code itself stays single-use...
  const burned = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: first.code, email: "stuck@example.org" }),
  }, env);
  assert.equal(burned.status, 409);

  // ...but an admin re-issue lets the invitee redeem into the same
  // account, and the missing grant is completed on the way.
  const second = await (await issue(env, "stuck@example.org")).json();
  const res = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: second.code, email: "stuck@example.org" }),
  }, env);
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.access_token, stuck.owner);
  assert.equal(body.credit_granted, true);
  assert.equal((await metering.listLedger(stuck.owner)).length, 1);
  assert.equal((await metering.balance(stuck.owner)).credit_usd, 100);
});

test("issue propagates storage errors without deleting the previous code", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const env = adminEnv(db);
  await joinWaitlist(env, "flaky@example.org");
  const first = await (await issue(env, "flaky@example.org")).json();

  // A storage that fails every INSERT: the issue must fail and the
  // previously issued code must still be redeemable.
  const inner = d1(db);
  const failingDb = { prepare(sql) {
    const stmt = inner.prepare(sql);
    if (/^INSERT (OR REPLACE )?INTO itnory_invites/.test(sql)) {
      return { bind: () => ({
        run: () => { throw new Error("D1 write unavailable"); },
        all: () => { throw new Error("D1 write unavailable"); },
      })};
    }
    return stmt;
  }};
  const res = await request("/api/admin/invites", {
    method: "POST", headers: adminHeaders,
    body: JSON.stringify({ email: "flaky@example.org" }),
  }, { DB: failingDb, ADMIN_TOKEN: ADMIN });
  assert.equal(res.status, 500);
  assert.deepEqual(await res.json(), { error: "Internal error" });

  const redeem = await request("/api/invites/redeem", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ code: first.code, email: "flaky@example.org" }),
  }, env);
  assert.equal(redeem.status, 200);
});

test("schema enforces at most one active invite per email", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const invites = await new Invites(d1(db), { random: countingRandom() }).init();
  await invites.db.prepare("INSERT INTO itnory_waitlist (email) VALUES (?)")
    .bind("m@example.org").run();
  const first = await invites.issue("m@example.org");

  // A second active row for the same email is rejected by the partial
  // unique index itself, not only by application code.
  assert.throws(() => db.prepare(
    "INSERT INTO itnory_invites (code, email, created_at, expires_at) VALUES (?,?,?,?)")
    .run("ZZZZ-ZZZZ-ZZZZ-ZZZZ", "m@example.org",
      new Date().toISOString(), new Date(Date.now() + 1e6).toISOString()),
    /UNIQUE/);

  // A redeemed row plus a fresh active code coexist (audit + re-issue).
  await invites.redeem(first.code, "m@example.org");
  const second = await invites.issue("m@example.org");
  assert.notEqual(second.code, first.code);
  const rows = db.prepare(
    "SELECT code, redeemed_at FROM itnory_invites ORDER BY code").all();
  assert.equal(rows.length, 2);
  assert.equal(rows.find(r => r.code === first.code).redeemed_at !== null, true);
  assert.equal(rows.find(r => r.code === second.code).redeemed_at, null);
});

test("concurrent double issue leaves exactly one working code", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  // Yielding wrapper: every statement awaits a macrotask so two
  // concurrent issue() calls genuinely interleave.
  const inner = d1(db);
  const tick = () => new Promise(r => setTimeout(r, 1));
  const yielding = { prepare(sql) {
    const stmt = inner.prepare(sql);
    return {
      run: async () => { await tick(); return stmt.run(); },
      all: async () => { await tick(); return stmt.all(); },
      bind: (...args) => {
        const bound = stmt.bind(...args);
        return {
          run: async () => { await tick(); return bound.run(); },
          all: async () => { await tick(); return bound.all(); },
        };
      },
    };
  }};
  // Fixed clock: both issues share one created_at (the same-ms tie that
  // used to delete both codes with the read-then-delete design).
  const fixed = Date.parse("2026-12-27T00:00:00.000Z");
  const invites = await new Invites(yielding, {
    now: () => fixed, random: countingRandom(),
  }).init();
  await yielding.prepare("INSERT INTO itnory_waitlist (email) VALUES (?)")
    .bind("tie@example.org").run();

  const [a, b] = await Promise.all([
    invites.issue("tie@example.org"),
    invites.issue("tie@example.org"),
  ]);
  assert.notEqual(a.code, b.code);

  // Exactly one active code survives, whatever the interleaving.
  const active = db.prepare(
    "SELECT code FROM itnory_invites WHERE email = ? AND redeemed_at IS NULL")
    .all("tie@example.org");
  assert.equal(active.length, 1);

  // The surviving code redeems; the superseded one is gone.
  const redemption = await invites.redeem(active[0].code, "tie@example.org");
  assert.equal(redemption.email, "tie@example.org");
  const superseded = [a.code, b.code].find(c => c !== active[0].code);
  await assert.rejects(invites.redeem(superseded, "tie@example.org"),
    e => e.status === 400 && /invalid invite code/.test(e.message));
});
