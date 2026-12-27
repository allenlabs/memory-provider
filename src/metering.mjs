// Metering and credit ledger for the Itnory beta. Business rules
// (DESIGN-DECISIONS.md, 2026-12-27): beta users receive a $100 credit
// valid for one year, there is no payment module yet, metering is on
// and everything is deducted from credit, and the default plan is free.
//
// Runs on the same driver seam as the Provider: swap the driver, keep
// the schema and semantics. Amounts are integer micro-USD (1e-6 USD)
// so ledger math never drifts on floats; rates may be fractional and
// are rounded once, at charge time. Rates are placeholders while
// PAYG vs subscription is undecided; tune them via the constructor.
import { randomUUID } from "node:crypto";
import { MemoryDriver } from "./drivers/memory.mjs";

export const MICROS_PER_USD = 1_000_000;

// Cost per operation kind, in micro-USD. Sealed and Share move
// ciphertext the provider cannot read, so they are free; only Assist
// operations, where the operator's AI processes plaintext under an
// explicit grant, are billed.
export const DEFAULT_RATES = {
  assist: { perRecordMicros: 10_000, perByteMicros: 0.001 }, // $0.01/record + $1/GB
  sealed: { perRecordMicros: 0, perByteMicros: 0 },
  share: { perRecordMicros: 0, perByteMicros: 0 },
};

// Default free plan: monthly volume caps per user, enforced on
// recorded usage. Calendar month, UTC.
export const DEFAULT_PLANS = {
  free: {
    recordsPerMonth: 10_000,
    bytesPerMonth: 1_000_000_000, // 1 GB
    assistRecordsPerMonth: 1_000,
  },
};

export const BETA_CREDIT_MICROS = 100 * MICROS_PER_USD; // $100
export const BETA_CREDIT_TTL_MS = 365 * 24 * 60 * 60 * 1000; // 1 year

export class Metering {
  constructor(driver = new MemoryDriver(), {
    plan = "free",
    plans = DEFAULT_PLANS,
    rates = DEFAULT_RATES,
    betaCreditMicros = BETA_CREDIT_MICROS,
    betaCreditTtlMs = BETA_CREDIT_TTL_MS,
    now = () => Date.now(),
  } = {}) {
    // Own-property checks: a kind or plan name that only exists on
    // Object.prototype ("constructor", "toString") must not pass
    // validation and poison the ledger with NaN amounts.
    if (!Object.hasOwn(plans, plan)) throw new Error(`unknown plan: ${plan}`);
    // Rates must be finite and non-negative: a negative rate would
    // bill nothing silently. Plan limits may be Infinity, which
    // disables that limit, mirroring the Provider's hard limits.
    for (const [kind, rate] of Object.entries(rates))
      for (const key of ["perRecordMicros", "perByteMicros"])
        if (typeof rate[key] !== "number" || !Number.isFinite(rate[key]) ||
            rate[key] < 0)
          throw new Error(`invalid rate: ${kind}.${key}`);
    for (const [name, limits] of Object.entries(plans))
      for (const key of ["recordsPerMonth", "bytesPerMonth",
          "assistRecordsPerMonth"])
        if (typeof limits[key] !== "number" || Number.isNaN(limits[key]) ||
            limits[key] < 0)
          throw new Error(`invalid plan limit: ${name}.${key}`);
    this.db = driver;
    this.plan = plan;
    this.plans = plans;
    this.rates = rates;
    this.betaCreditMicros = betaCreditMicros;
    this.betaCreditTtlMs = betaCreditTtlMs;
    this.now = now;
  }
  async init() { await this.db.init(); return this; }

  #iso(t = this.now()) { return new Date(t).toISOString(); }
  #monthKey(t = this.now()) { return this.#iso(t).slice(0, 7); }

  #validateOwner(owner) {
    if (typeof owner !== "string" || !owner)
      throw new Error("owner required");
  }

  #validate(owner, { kind, records, bytes }) {
    this.#validateOwner(owner);
    if (typeof kind !== "string" || !Object.hasOwn(this.rates, kind))
      throw new Error(`unknown operation kind: ${kind}`);
    if (!Number.isInteger(records) || records < 0)
      throw new Error("records must be a non-negative integer");
    if (!Number.isInteger(bytes) || bytes < 0)
      throw new Error("bytes must be a non-negative integer");
  }

  async #monthUsage(owner) {
    const key = this.#monthKey();
    const events = (await this.db.listUsage(owner))
      .filter(e => e.created_at.slice(0, 7) === key);
    return {
      key,
      records: events.reduce((n, e) => n + e.records, 0),
      bytes: events.reduce((n, e) => n + e.bytes, 0),
      assist_records: events.filter(e => e.kind === "assist")
        .reduce((n, e) => n + e.records, 0),
    };
  }

  // Record a usage event (operation kind, record count, bytes).
  // Free plan monthly limits are enforced before any write: a
  // rejected event is never recorded.
  async recordUsage(owner, { kind, records = 1, bytes = 0 } = {}) {
    this.#validate(owner, { kind, records, bytes });
    const limits = this.plans[this.plan];
    const usage = await this.#monthUsage(owner);
    if (usage.records + records > limits.recordsPerMonth)
      throw new Error(`${this.plan} plan limit reached: at most ` +
        `${limits.recordsPerMonth} records per month`);
    if (usage.bytes + bytes > limits.bytesPerMonth)
      throw new Error(`${this.plan} plan limit reached: at most ` +
        `${limits.bytesPerMonth} bytes per month`);
    if (kind === "assist" &&
        usage.assist_records + records > limits.assistRecordsPerMonth)
      throw new Error(`${this.plan} plan limit reached: at most ` +
        `${limits.assistRecordsPerMonth} assist records per month`);
    const event = { id: randomUUID(), owner, kind, records, bytes,
      created_at: this.#iso() };
    await this.db.addUsage(event);
    return event;
  }

  // One-time $100 beta credit, expiring one year after the grant.
  // The deterministic id plus insert-only write makes the once-per-owner
  // rule atomic on every driver: a concurrent second grant conflicts on
  // the primary key instead of passing a list-then-insert check.
  async grantBetaCredit(owner) {
    this.#validateOwner(owner);
    const entry = { id: `beta-grant:${owner}`, owner, kind: "beta_grant",
      amount_micros: this.betaCreditMicros,
      expires_at: this.#iso(this.now() + this.betaCreditTtlMs),
      created_at: this.#iso() };
    if (!await this.db.insertLedgerEntry(entry))
      throw new Error("beta credit already granted");
    return entry;
  }

  // Balance inquiry: spendable credit plus the ledger breakdown and
  // current-month usage against plan limits. Expired grants count as
  // expired, not as credit. Credit can read negative when a grant
  // expires after spending; that overdraft is reported, not clamped.
  async balance(owner) {
    this.#validateOwner(owner);
    const now = this.now();
    let granted = 0, spent = 0, expired = 0;
    for (const e of await this.db.listLedger(owner)) {
      if (e.amount_micros < 0) spent += -e.amount_micros;
      else if (e.expires_at && Date.parse(e.expires_at) <= now)
        expired += e.amount_micros;
      else granted += e.amount_micros;
    }
    const credit = granted - spent;
    const usage = await this.#monthUsage(owner);
    const usd = micros => micros / MICROS_PER_USD;
    return {
      plan: this.plan,
      credit_micros: credit, credit_usd: usd(credit),
      granted_micros: granted, granted_usd: usd(granted),
      spent_micros: spent, spent_usd: usd(spent),
      expired_micros: expired, expired_usd: usd(expired),
      // Copy: handing out the internal limits object would let a
      // caller mutate plan configuration through the response.
      month: { ...usage, limits: { ...this.plans[this.plan] } },
    };
  }

  // Read the audit trail: recorded usage events and ledger entries,
  // oldest first, per owner. Drivers return copies, so callers cannot
  // mutate stored state through these.
  async listUsage(owner) {
    this.#validateOwner(owner);
    return this.db.listUsage(owner);
  }

  async listLedger(owner) {
    this.#validateOwner(owner);
    return this.db.listLedger(owner);
  }

  // Deduct the cost of an operation from credit. Assist operations
  // are billed per the rates table; Sealed and Share are free and
  // leave no ledger entry. Throws before any write when credit is
  // insufficient.
  //
  // Known limitation: the balance check and the ledger write are not
  // atomic, so two concurrent charges can both pass the check and
  // overdraw. The minimal driver executor has no conditional-write
  // primitive to close this portably; the Provider's limit checks
  // have the same shape. Sequential overdraft is impossible.
  async charge(owner, { kind, records = 1, bytes = 0 } = {}) {
    this.#validate(owner, { kind, records, bytes });
    const rate = this.rates[kind];
    const cost = Math.round(records * rate.perRecordMicros +
      bytes * rate.perByteMicros);
    const before = await this.balance(owner);
    if (cost <= 0)
      return { kind, records, bytes, cost_micros: 0, cost_usd: 0,
        balance_micros: before.credit_micros,
        balance_usd: before.credit_usd };
    if (cost > before.credit_micros)
      throw new Error(`insufficient credit: cost ${cost} micros ` +
        `exceeds balance ${before.credit_micros} micros`);
    const entry = { id: randomUUID(), owner, kind: "charge",
      amount_micros: -cost, expires_at: null, created_at: this.#iso(),
      usage: { kind, records, bytes } };
    await this.db.addLedgerEntry(entry);
    const after = before.credit_micros - cost;
    return { kind, records, bytes, cost_micros: cost,
      cost_usd: cost / MICROS_PER_USD,
      balance_micros: after, balance_usd: after / MICROS_PER_USD };
  }
}
