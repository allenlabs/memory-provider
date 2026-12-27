import { test } from "node:test";
import assert from "node:assert";
import { Provider } from "../src/store.mjs";
import { MemoryDriver } from "../src/drivers/memory.mjs";
import { sqliteDriver } from "../src/drivers/sqlite.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";
import { postgresDriver } from "../src/drivers/postgres.mjs";

// Same contract suite runs against every driver: platform-agnostic proof.
const drivers = {
  memory: () => new MemoryDriver(),
  sqlite: () => sqliteDriver(":memory:"),
  // D1-shaped fake over SQLite: prepare/bind/run/all like a Worker binding.
  d1: () => {
    const inner = sqliteDriver(":memory:");
    return d1Driver({ prepare: sql => ({
      bind: (...p) => ({ run: () => inner.run(sql, p),
        all: async () => ({ results: await inner.all(sql, p) }) }),
      run: () => inner.exec(sql),
    })});
  },
  // PostgreSQL-shaped fake: query(sql, params) with $n placeholders,
  // translated to SQLite ? for the test. Real deployments pass a pg Pool.
  postgres: () => {
    const inner = sqliteDriver(":memory:");
    return postgresDriver({ query: async (sql, params = []) => {
      const translated = sql.replace(/\$\d+/g, "?");
      if (/^CREATE/i.test(sql)) { await inner.exec(translated); return { rows: [] }; }
      if (/^SELECT/i.test(sql)) return { rows: await inner.all(translated, params) };
      await inner.run(translated, params); return { rows: [] };
    }});
  },
};

for (const [name, make] of Object.entries(drivers)) {
  test(`[${name}] sealed rejects plaintext, accepts ciphertext`, async () => {
    const p = await new Provider(make()).init();
    await assert.rejects(p.add("alice", { profile: "sealed",
      content: "plain", provenance: { source: "user" } }), /rejects plaintext/);
    const r = await p.add("alice", { profile: "sealed", ciphertext: "abc",
      provenance: { source: "user" } });
    assert.equal((await p.get("alice", r.id)).ciphertext, "abc");
    assert.equal(await p.get("bob", r.id), null);
  });

  test(`[${name}] assist requires grant; share grant + revocation`, async () => {
    const p = await new Provider(make()).init();
    await assert.rejects(p.add("alice", { profile: "assist",
      content: "note", provenance: { source: "user" } }), /Assist grant/);
    await p.createGrant("alice", { kind: "assist", grantee: "operator-ai" });
    await p.add("alice", { profile: "assist", content: "note",
      provenance: { source: "user" } });
    assert.equal((await p.search("alice", "note")).length, 1);

    const r = await p.add("alice", { profile: "share", ciphertext: "xyz",
      provenance: { source: "user" } });
    assert.equal(await p.get("bob", r.id, "bob"), null);
    const g = await p.createGrant("alice",
      { kind: "share", grantee: "bob", scope: [r.id] });
    assert.equal((await p.get("bob", r.id, "bob")).ciphertext, "xyz");
    await p.revokeGrant("alice", g.id);
    assert.equal(await p.get("bob", r.id, "bob"), null);
  });

  test(`[${name}] forget propagates to derived`, async () => {
    const p = await new Provider(make()).init();
    const a = await p.add("alice", { profile: "sealed", ciphertext: "a",
      provenance: { source: "user" } });
    const d = await p.add("alice", { profile: "sealed", ciphertext: "d",
      provenance: { source: "derived" }, derived_from: [a.id] });
    const report = await p.forget("alice", a.id);
    assert.deepEqual(report.propagated_to, [d.id]);
    assert.equal(await p.get("alice", d.id), null);
  });
}
