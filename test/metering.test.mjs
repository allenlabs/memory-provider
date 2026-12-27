// Tests for metering and the credit ledger: usage events, the $100
// beta credit (1-year expiry), balance inquiry, deduction (Assist
// billed, Sealed free), and default free plan limits. The contract
// suite runs against every driver, same as the Provider suite.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Metering, MICROS_PER_USD, BETA_CREDIT_MICROS,
  BETA_CREDIT_TTL_MS, DEFAULT_PLANS } from "../src/metering.mjs";
import { Provider } from "../src/store.mjs";
import { MemoryDriver } from "../src/drivers/memory.mjs";
import { sqliteDriver } from "../src/drivers/sqlite.mjs";
import { d1Driver } from "../src/drivers/d1.mjs";
import { postgresDriver } from "../src/drivers/postgres.mjs";

// Same driver fakes as provider.test.mjs: platform-agnostic proof.
const drivers = {
  memory: () => new MemoryDriver(),
  sqlite: () => sqliteDriver(":memory:"),
  d1: () => {
    const inner = sqliteDriver(":memory:");
    return d1Driver({ prepare: sql => ({
      bind: (...p) => ({ run: () => inner.run(sql, p),
        all: async () => ({ results: await inner.all(sql, p) }) }),
      run: () => inner.exec(sql),
    })});
  },
  // PostgreSQL-shaped fake over SQLite. INSERT ... RETURNING must read
  // rows back, like a real pg client, so insert-only writes are tested.
  postgres: () => {
    const inner = sqliteDriver(":memory:");
    return postgresDriver({ query: async (sql, params = []) => {
      const translated = sql.replace(/\$\d+/g, "?");
      if (/^CREATE/i.test(sql)) { await inner.exec(translated); return { rows: [] }; }
      if (/^SELECT/i.test(sql) || /RETURNING/i.test(sql))
        return { rows: await inner.all(translated, params) };
      await inner.run(translated, params); return { rows: [] };
    }});
  },
};

// Injectable clock: t is mutable so tests can cross expiry and
// month boundaries without waiting.
const fakeClock = (start = "2026-12-27T00:00:00.000Z") => {
  let t = Date.parse(start);
  return { now: () => t, advance: ms => { t += ms; },
    set: iso => { t = Date.parse(iso); } };
};

for (const [name, make] of Object.entries(drivers)) {
  test(`[${name}] usage events record kind, records, bytes`, async () => {
    const m = await new Metering(make()).init();
    const e = await m.recordUsage("alice", { kind: "sealed",
      records: 2, bytes: 512 });
    assert.equal(e.kind, "sealed");
    assert.equal(e.records, 2);
    assert.equal(e.bytes, 512);
    assert.equal(e.owner, "alice");
    const b = await m.balance("alice");
    assert.equal(b.month.records, 2);
    assert.equal(b.month.bytes, 512);
    // Events are per owner.
    assert.equal((await m.balance("bob")).month.records, 0);
  });

  test(`[${name}] beta credit grants $100 and assist charges deduct`, async () => {
    const m = await new Metering(make()).init();
    assert.equal((await m.balance("alice")).credit_usd, 0);
    const grant = await m.grantBetaCredit("alice");
    assert.equal(grant.amount_micros, BETA_CREDIT_MICROS);
    assert.equal(BETA_CREDIT_MICROS, 100 * MICROS_PER_USD);
    assert.equal((await m.balance("alice")).credit_usd, 100);

    // Assist is billed: 1 record at the default $0.01/record.
    const c = await m.charge("alice", { kind: "assist", records: 1 });
    assert.equal(c.cost_micros, 10_000);
    assert.equal(c.balance_micros, BETA_CREDIT_MICROS - 10_000);
    assert.equal((await m.balance("alice")).credit_micros,
      BETA_CREDIT_MICROS - 10_000);

    // Sealed is free: no deduction, no ledger entry.
    const s = await m.charge("alice", { kind: "sealed", records: 5,
      bytes: 1000 });
    assert.equal(s.cost_micros, 0);
    // Share is free too: ciphertext relay, no plaintext processing.
    assert.equal((await m.charge("alice", { kind: "share", records: 5 }))
      .cost_micros, 0);
    const b = await m.balance("alice");
    assert.equal(b.credit_micros, BETA_CREDIT_MICROS - 10_000);
    assert.equal(b.spent_micros, 10_000);
  });

  test(`[${name}] beta credit is granted once per owner`, async () => {
    const m = await new Metering(make()).init();
    await m.grantBetaCredit("alice");
    await assert.rejects(m.grantBetaCredit("alice"), /already granted/);
    // Per owner: bob still receives his own grant.
    await m.grantBetaCredit("bob");
    assert.equal((await m.balance("bob")).credit_usd, 100);
    assert.equal((await m.balance("alice")).credit_usd, 100);
  });

  test(`[${name}] insufficient credit throws before any write`, async () => {
    const m = await new Metering(make()).init();
    await assert.rejects(m.charge("alice", { kind: "assist", records: 1 }),
      /insufficient credit/);
    assert.equal((await m.balance("alice")).spent_micros, 0);
    await m.grantBetaCredit("alice");
    // Draining the credit exactly is allowed; one more record is not.
    await m.charge("alice", { kind: "assist", records: 10_000 });
    assert.equal((await m.balance("alice")).credit_micros, 0);
    await assert.rejects(m.charge("alice", { kind: "assist", records: 1 }),
      /insufficient credit/);
    assert.equal((await m.balance("alice")).spent_micros,
      BETA_CREDIT_MICROS);
  });
}

test("beta credit expires one year after the grant", async () => {
  const clock = fakeClock();
  const m = await new Metering(new MemoryDriver(),
    { now: clock.now }).init();
  const grant = await m.grantBetaCredit("alice");
  assert.equal(Date.parse(grant.expires_at) - Date.parse(grant.created_at),
    BETA_CREDIT_TTL_MS);
  assert.equal(BETA_CREDIT_TTL_MS, 365 * 24 * 60 * 60 * 1000);

  // Just before expiry the credit is still spendable.
  clock.set("2027-12-26T23:59:59.000Z");
  assert.equal((await m.balance("alice")).credit_usd, 100);
  // At expiry it is gone and reported as expired, not spent.
  clock.set("2027-12-27T00:00:00.000Z");
  const b = await m.balance("alice");
  assert.equal(b.credit_micros, 0);
  assert.equal(b.expired_micros, BETA_CREDIT_MICROS);
  assert.equal(b.spent_micros, 0);
  await assert.rejects(m.charge("alice", { kind: "assist", records: 1 }),
    /insufficient credit/);
});

test("default free plan limits are exposed and enforced per month", async () => {
  const clock = fakeClock();
  const m = await new Metering(new MemoryDriver(), {
    now: clock.now,
    plans: { free: { recordsPerMonth: 3, bytesPerMonth: 1000,
      assistRecordsPerMonth: 2 } },
  }).init();
  assert.deepEqual(DEFAULT_PLANS.free, {
    recordsPerMonth: 10_000, bytesPerMonth: 1_000_000_000,
    assistRecordsPerMonth: 1_000 });

  await m.recordUsage("alice", { kind: "sealed", records: 2, bytes: 600 });
  await m.recordUsage("alice", { kind: "assist", records: 1, bytes: 400 });
  // Record cap: 3 reached, a 4th record is rejected and not recorded.
  await assert.rejects(m.recordUsage("alice", { kind: "sealed" }),
    /records per month/);
  assert.equal((await m.balance("alice")).month.records, 3);

  // Byte cap on a fresh owner.
  await assert.rejects(m.recordUsage("bob", { kind: "sealed",
    bytes: 1001 }), /bytes per month/);
  assert.equal((await m.balance("bob")).month.bytes, 0);

  // Assist cap: carol uses 2 assist records, a 3rd is rejected even
  // though her total record count is under the record cap.
  await m.recordUsage("carol", { kind: "assist", records: 2 });
  await assert.rejects(m.recordUsage("carol", { kind: "assist" }),
    /assist records per month/);
  // Sealed records do not count toward the assist cap.
  await m.recordUsage("carol", { kind: "sealed" });

  // Limits reset on the next calendar month.
  clock.set("2027-01-01T00:00:00.000Z");
  await m.recordUsage("alice", { kind: "sealed", records: 3 });
  assert.equal((await m.balance("alice")).month.records, 3);
  assert.equal((await m.balance("alice")).month.key, "2027-01");
});

test("validation rejects bad events and unknown kinds", async () => {
  const m = await new Metering(new MemoryDriver()).init();
  await assert.rejects(m.recordUsage("alice", { kind: "nope" }),
    /unknown operation kind/);
  await assert.rejects(m.recordUsage("alice", { kind: "sealed",
    records: -1 }), /non-negative integer/);
  await assert.rejects(m.recordUsage("alice", { kind: "sealed",
    records: 1.5 }), /non-negative integer/);
  await assert.rejects(m.recordUsage("alice", { kind: "sealed",
    bytes: -1 }), /non-negative integer/);
  await assert.rejects(m.recordUsage("", { kind: "sealed" }),
    /owner required/);
  await assert.rejects(m.charge("alice", { kind: "nope" }),
    /unknown operation kind/);
  await assert.rejects(m.balance(""), /owner required/);
  await assert.rejects(m.grantBetaCredit(""), /owner required/);
  assert.equal((await m.balance("alice")).month.records, 0);
});

test("usage recording and deduction are separate: neither implies the other", async () => {
  const m = await new Metering(new MemoryDriver()).init();
  await m.grantBetaCredit("alice");
  // Recording usage alone never touches the ledger.
  await m.recordUsage("alice", { kind: "assist", records: 3, bytes: 100 });
  const b = await m.balance("alice");
  assert.equal(b.credit_micros, BETA_CREDIT_MICROS);
  assert.equal(b.spent_micros, 0);
  assert.equal(b.month.records, 3);
  // Charging alone records no usage event, so plan limits only bind
  // through recordUsage; callers meter an operation as
  // recordUsage() then charge().
  await m.charge("alice", { kind: "assist", records: 1 });
  assert.equal((await m.balance("alice")).month.records, 3);
});

test("charge rounds fractional rates once, at charge time", async () => {
  const m = await new Metering(new MemoryDriver(), {
    rates: { assist: { perRecordMicros: 0, perByteMicros: 0.5 },
      sealed: { perRecordMicros: 0, perByteMicros: 0 } },
  }).init();
  await m.grantBetaCredit("alice");
  // 3 bytes * 0.5 micros = 1.5 -> rounds to 2 micros.
  const c = await m.charge("alice", { kind: "assist", bytes: 3 });
  assert.equal(c.cost_micros, 2);
  assert.equal((await m.balance("alice")).credit_micros,
    BETA_CREDIT_MICROS - 2);
});

test("balance reports granted, spent, and expired separately", async () => {
  const clock = fakeClock();
  const m = await new Metering(new MemoryDriver(),
    { now: clock.now }).init();
  await m.grantBetaCredit("alice");
  await m.charge("alice", { kind: "assist", records: 2 }); // $0.02
  let b = await m.balance("alice");
  assert.equal(b.granted_micros, BETA_CREDIT_MICROS);
  assert.equal(b.spent_micros, 20_000);
  assert.equal(b.credit_micros, BETA_CREDIT_MICROS - 20_000);
  assert.equal(b.expired_micros, 0);
  assert.equal(b.plan, "free");
  assert.deepEqual(b.month.limits, DEFAULT_PLANS.free);

  // Spending survives expiry; the unspent remainder expires.
  clock.advance(BETA_CREDIT_TTL_MS);
  b = await m.balance("alice");
  assert.equal(b.granted_micros, 0);
  assert.equal(b.expired_micros, BETA_CREDIT_MICROS);
  assert.equal(b.spent_micros, 20_000);
  assert.equal(b.credit_micros, -20_000);
});

test("unknown plan is rejected at construction", async () => {
  assert.throws(() => new Metering(new MemoryDriver(),
    { plan: "gold" }), /unknown plan/);
});

test("construction rejects invalid rates and plan limits", async () => {
  const bad = (opts, re) => assert.throws(
    () => new Metering(new MemoryDriver(), opts), re);
  bad({ rates: { assist: { perRecordMicros: -1, perByteMicros: 0 } } },
    /invalid rate/);
  bad({ rates: { assist: { perRecordMicros: NaN, perByteMicros: 0 } } },
    /invalid rate/);
  bad({ rates: { assist: { perRecordMicros: Infinity, perByteMicros: 0 } } },
    /invalid rate/);
  bad({ plans: { free: { recordsPerMonth: -1, bytesPerMonth: 1,
    assistRecordsPerMonth: 1 } } }, /invalid plan limit/);
  bad({ plans: { free: { recordsPerMonth: 1, bytesPerMonth: 1 } } },
    /invalid plan limit/);
});

test("Infinity disables a plan limit", async () => {
  const m = await new Metering(new MemoryDriver(), {
    plans: { free: { recordsPerMonth: Infinity, bytesPerMonth: Infinity,
      assistRecordsPerMonth: Infinity } },
  }).init();
  for (let i = 0; i < 50; i++)
    await m.recordUsage("alice", { kind: "assist", records: 100,
      bytes: 10_000_000 });
  assert.equal((await m.balance("alice")).month.records, 5000);
});

test("limit errors name the configured plan", async () => {
  const m = await new Metering(new MemoryDriver(), {
    plan: "pro",
    plans: { pro: { recordsPerMonth: 1, bytesPerMonth: 100,
      assistRecordsPerMonth: 1 } },
  }).init();
  await m.recordUsage("alice", { kind: "sealed" });
  await assert.rejects(m.recordUsage("alice", { kind: "sealed" }),
    /pro plan limit reached/);
});

test("mutating a balance response cannot corrupt plan configuration", async () => {
  const m = await new Metering(new MemoryDriver(), {
    plans: { free: { recordsPerMonth: 2, bytesPerMonth: 100,
      assistRecordsPerMonth: 2 } },
  }).init();
  const b = await m.balance("alice");
  b.month.limits.recordsPerMonth = 10_000;
  b.month.limits.bytesPerMonth = 10_000;
  // Enforcement still uses the configured limits, not the mutated copy.
  await m.recordUsage("alice", { kind: "sealed", records: 2 });
  await assert.rejects(m.recordUsage("alice", { kind: "sealed" }),
    /records per month/);
});

test("prototype-chain names are rejected as kinds and plans", async () => {
  // Regression: rates["constructor"] used to resolve through
  // Object.prototype, pass validation, and write NaN amounts that
  // poisoned the whole balance.
  const m = await new Metering(new MemoryDriver()).init();
  await m.grantBetaCredit("alice");
  for (const kind of ["constructor", "toString", "hasOwnProperty"])
    await assert.rejects(m.charge("alice", { kind, records: 1 }),
      /unknown operation kind/);
  await assert.rejects(m.recordUsage("alice", { kind: "constructor" }),
    /unknown operation kind/);
  assert.throws(() => new Metering(new MemoryDriver(),
    { plan: "constructor" }), /unknown plan/);
  // The ledger is untouched and the balance intact.
  const b = await m.balance("alice");
  assert.equal(b.credit_micros, BETA_CREDIT_MICROS);
  assert.equal((await m.listLedger("alice")).length, 1);
});

test("listUsage and listLedger expose the audit trail per owner", async () => {
  const m = await new Metering(new MemoryDriver()).init();
  await m.grantBetaCredit("alice");
  await m.recordUsage("alice", { kind: "sealed", records: 2, bytes: 50 });
  await m.charge("alice", { kind: "assist", records: 1, bytes: 10 });
  await m.recordUsage("bob", { kind: "sealed" });

  const events = await m.listUsage("alice");
  assert.equal(events.length, 1);
  assert.deepEqual({ kind: events[0].kind, records: events[0].records,
    bytes: events[0].bytes }, { kind: "sealed", records: 2, bytes: 50 });

  const entries = await m.listLedger("alice");
  assert.equal(entries.length, 2);
  assert.equal(entries[0].kind, "beta_grant");
  assert.equal(entries[0].amount_micros, BETA_CREDIT_MICROS);
  assert.equal(entries[1].kind, "charge");
  assert.equal(entries[1].amount_micros, -10_000);
  assert.deepEqual(entries[1].usage,
    { kind: "assist", records: 1, bytes: 10 });

  // Per owner, and owner is validated.
  assert.equal((await m.listUsage("bob")).length, 1);
  assert.equal((await m.listLedger("bob")).length, 0);
  await assert.rejects(m.listUsage(""), /owner required/);
  await assert.rejects(m.listLedger(""), /owner required/);

  // Returned rows are copies: mutating them changes nothing stored.
  entries[1].amount_micros = 0;
  assert.equal((await m.listLedger("alice"))[1].amount_micros, -10_000);
});

test("provider and metering share one driver and schema", async () => {
  // The deployment pattern: one D1 database behind both the Provider
  // and the Metering, each running init() over the unified schema.
  const db = sqliteDriver(":memory:");
  const m = await new Metering(db).init();
  const p = await new Provider(db).init();
  const rec = await p.add("alice", { profile: "sealed", ciphertext: "abc",
    provenance: { source: "metering-test" } });
  await m.grantBetaCredit("alice");
  await m.recordUsage("alice", { kind: "sealed", records: 1, bytes: 3 });
  await m.charge("alice", { kind: "assist", records: 1 });

  assert.equal((await p.get("alice", rec.id)).ciphertext, "abc");
  const b = await m.balance("alice");
  assert.equal(b.credit_micros, BETA_CREDIT_MICROS - 10_000);
  assert.equal(b.month.records, 1);
  // Record limits and credit limits stay independent.
  assert.equal((await p.exportAll("alice")).records.length, 1);
});
