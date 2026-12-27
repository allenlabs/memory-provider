import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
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
