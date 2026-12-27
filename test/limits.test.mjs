// Tests for the Provider hard limits: per-user record count and
// per-record size, both tunable via constructor options.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Provider } from "../src/store.mjs";
import { MemoryDriver } from "../src/drivers/memory.mjs";

const sealed = (ciphertext = "abc") => ({ profile: "sealed", ciphertext,
  provenance: { source: "limits-test" } });
const sizeOf = rec => new TextEncoder().encode(JSON.stringify(rec)).length;

test("defaults: 10000 records per user, 256KB per record", async () => {
  const p = await new Provider().init();
  assert.equal(p.maxRecordsPerUser, 10000);
  assert.equal(p.maxRecordBytes, 256 * 1024);
});

test("record count cap is enforced and adjustable", async () => {
  const p = await new Provider(new MemoryDriver(),
    { maxRecordsPerUser: 2 }).init();
  await p.add("alice", sealed());
  await p.add("alice", sealed());
  await assert.rejects(p.add("alice", sealed()), /count limit/);
  // The cap is per user: bob is unaffected.
  await p.add("bob", sealed());
});

test("forgotten records do not count toward the cap", async () => {
  const p = await new Provider(new MemoryDriver(),
    { maxRecordsPerUser: 2 }).init();
  const a = await p.add("alice", sealed());
  await p.add("alice", sealed());
  await p.forget("alice", a.id);
  await p.add("alice", sealed());
});

test("count cap applies to update; a rejected update leaves the original active", async () => {
  const p = await new Provider(new MemoryDriver(),
    { maxRecordsPerUser: 2 }).init();
  const a = await p.add("alice", sealed());
  await p.add("alice", sealed());
  await assert.rejects(p.update("alice", a.id, { type: "note" }),
    /count limit/);
  assert.equal((await p.get("alice", a.id)).status, "active");

  const roomy = await new Provider(new MemoryDriver(),
    { maxRecordsPerUser: 3 }).init();
  const r = await roomy.add("alice", sealed());
  await roomy.add("alice", sealed());
  const updated = await roomy.update("alice", r.id, { type: "note" });
  assert.equal(updated.supersedes, r.id);
  assert.equal((await roomy.get("alice", r.id)).status, "superseded");
});

test("record size cap is enforced at the exact byte boundary", async () => {
  const CAP = 4096;
  const p = await new Provider(new MemoryDriver(),
    { maxRecordBytes: CAP }).init();
  // Every record shares the same envelope field lengths (36-char UUID,
  // 24-char ISO timestamp), so the overhead beyond the ciphertext is
  // constant and the boundary can be hit exactly. ASCII ciphertext keeps
  // string length equal to byte length.
  const probe = await p.add("alice", sealed("x"));
  const overhead = sizeOf(probe) - 1;
  const exact = await p.add("alice", sealed("x".repeat(CAP - overhead)));
  assert.equal(sizeOf(exact), CAP);
  await assert.rejects(p.add("alice", sealed("x".repeat(CAP - overhead + 1))),
    /too large/);
});

test("size cap applies to update; a rejected update leaves the original active", async () => {
  const p = await new Provider(new MemoryDriver(),
    { maxRecordBytes: 1024 }).init();
  const a = await p.add("alice", sealed());
  await assert.rejects(p.update("alice", a.id,
    { ciphertext: "x".repeat(2048) }), /too large/);
  const stored = await p.get("alice", a.id);
  assert.equal(stored.status, "active");
  assert.equal(stored.ciphertext, "abc");
});

test("default 256KB size cap: over is rejected, under is accepted", async () => {
  const p = await new Provider().init();
  await assert.rejects(p.add("alice", sealed("x".repeat(256 * 1024))),
    /too large/);
  const ok = await p.add("alice", sealed("x".repeat(200 * 1024)));
  assert.equal(ok.ciphertext.length, 200 * 1024);
});

test("Infinity disables a limit", async () => {
  const p = await new Provider(new MemoryDriver(),
    { maxRecordsPerUser: Infinity, maxRecordBytes: Infinity }).init();
  for (let i = 0; i < 5; i++) await p.add("alice", sealed());
  await p.add("alice", sealed("x".repeat(300 * 1024)));
});
