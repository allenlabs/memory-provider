import { test } from "node:test";
import assert from "node:assert";
import { Provider } from "../src/store.mjs";

test("sealed rejects plaintext, accepts ciphertext", () => {
  const p = new Provider();
  assert.throws(() => p.add("alice", { profile: "sealed",
    content: "plain", provenance: { source: "user" } }), /rejects plaintext/);
  const r = p.add("alice", { profile: "sealed", ciphertext: "abc",
    provenance: { source: "user" } });
  assert.equal(p.get("alice", r.id).ciphertext, "abc");
  assert.equal(p.get("bob", r.id), null);
});

test("assist requires grant and logs exposure", () => {
  const p = new Provider();
  assert.throws(() => p.add("alice", { profile: "assist",
    content: "note", provenance: { source: "user" } }), /Assist grant/);
  p.createGrant("alice", { kind: "assist", grantee: "operator-ai" });
  const r = p.add("alice", { profile: "assist", content: "note",
    provenance: { source: "user" } });
  assert.equal(p.search("alice", "note").length, 1);
  assert.ok(p.exposures.length >= 1);
});

test("share grant lets grantee read ciphertext, revocation stops it", () => {
  const p = new Provider();
  const r = p.add("alice", { profile: "share", ciphertext: "xyz",
    provenance: { source: "user" } });
  assert.equal(p.get("bob", r.id, "bob"), null);
  const g = p.createGrant("alice",
    { kind: "share", grantee: "bob", scope: [r.id] });
  assert.equal(p.get("bob", r.id, "bob").ciphertext, "xyz");
  p.revokeGrant("alice", g.id);
  assert.equal(p.get("bob", r.id, "bob"), null);
});

test("forget propagates to derived across profiles", () => {
  const p = new Provider();
  const a = p.add("alice", { profile: "sealed", ciphertext: "a",
    provenance: { source: "user" } });
  const d = p.add("alice", { profile: "sealed", ciphertext: "d",
    provenance: { source: "derived" }, derived_from: [a.id] });
  const report = p.forget("alice", a.id);
  assert.deepEqual(report.propagated_to, [d.id]);
  assert.equal(p.get("alice", d.id), null);
});
