// Waitlist invite flow for the Itnory beta: admin-issued, single-use,
// expiring invite codes stored in D1, redeemed for the $100 beta credit.
// Like itnory_waitlist, this is deployment-specific raw D1 and lives next
// to the Worker entry rather than on the platform-agnostic driver seam.
//
// Flow: a user joins the waitlist (POST /api/waitlist), an admin lists
// the waitlist and issues an invite code (Authorization: Bearer
// env.ADMIN_TOKEN), and the invitee redeems code + email on the landing
// page (POST /api/invites/redeem). Redemption atomically consumes the
// code and grants the beta credit through src/metering.mjs.
//
// Signup identity: this repo's auth is a dev stub (the bearer token is
// the owner id; production replaces it with Allen Labs auth JWT
// verification). Redemption mints a random owner id on first use and
// binds it to the invitee's email for life, returning it as the
// invitee's access token; later codes for the same email redeem into
// the same account.
import { Metering, MICROS_PER_USD } from "../../src/metering.mjs";
import { d1Driver } from "../../src/drivers/d1.mjs";

export const INVITE_TTL_MS = 14 * 24 * 60 * 60 * 1000; // 14 days
export const MIN_TTL_MS = 60 * 60 * 1000; // 1 hour
export const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

// Unambiguous alphabet: no 0/O, no 1/I/L, no U. 30 characters; bytes
// are drawn with rejection sampling so every code character is uniform.
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTVWXYZ23456789";
const CODE_LENGTH = 16;
const CODE_GROUP = 4;

export const WAITLIST_DDL = `CREATE TABLE IF NOT EXISTS itnory_waitlist (
  email TEXT PRIMARY KEY, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
)`;
const INVITES_DDL = `CREATE TABLE IF NOT EXISTS itnory_invites (
  code TEXT PRIMARY KEY, email TEXT NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL,
  redeemed_at TEXT, redeemed_by TEXT
)`;
const INVITES_EMAIL_DDL =
  "CREATE INDEX IF NOT EXISTS itnory_invites_email ON itnory_invites(email)";
// Schema-level invariant: at most one unredeemed (active) code per
// email, enforced by the database rather than by read-then-write
// sequences that races can defeat. Re-issue uses INSERT OR REPLACE,
// which atomically supersedes the previous active code.
const INVITES_ONE_ACTIVE_DDL =
  `CREATE UNIQUE INDEX IF NOT EXISTS itnory_invites_one_active
   ON itnory_invites(email) WHERE redeemed_at IS NULL`;

export class InviteError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

// D1 reports write counts at result.meta.changes; node:sqlite (used by
// the test fakes) reports result.changes. Accept both.
const changesOf = result => result?.meta?.changes ?? result?.changes ?? 0;

export class Invites {
  #ready = false;

  constructor(db, { now = () => Date.now(), random, ttlMs = INVITE_TTL_MS } = {}) {
    if (!db) throw new Error("db required");
    this.db = db;
    this.now = now;
    this.random = random ?? (n => crypto.getRandomValues(new Uint8Array(n)));
    this.ttlMs = ttlMs;
  }

  async init() {
    if (this.#ready) return this;
    await this.db.prepare(WAITLIST_DDL).run();
    await this.db.prepare(INVITES_DDL).run();
    await this.db.prepare(INVITES_EMAIL_DDL).run();
    await this.db.prepare(INVITES_ONE_ACTIVE_DDL).run();
    this.#ready = true;
    return this;
  }

  #iso(t = this.now()) { return new Date(t).toISOString(); }

  // Normalize a user-typed code: uppercase, drop anything that is not
  // alphanumeric, re-group. "abcd efgh" and "ABCD-EFGH" are the same code.
  static normalizeCode(value) {
    if (typeof value !== "string") return "";
    const raw = value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const groups = [];
    for (let i = 0; i < raw.length; i += CODE_GROUP)
      groups.push(raw.slice(i, i + CODE_GROUP));
    return groups.join("-");
  }

  static normalizeEmail(value) {
    return typeof value === "string" ? value.trim().toLowerCase() : "";
  }

  #newCode() {
    const chars = [];
    while (chars.length < CODE_LENGTH) {
      for (const byte of this.random(CODE_LENGTH)) {
        if (byte >= 240) continue; // rejection sampling: 240 = 30 * 8
        chars.push(CODE_ALPHABET[byte % CODE_ALPHABET.length]);
        if (chars.length === CODE_LENGTH) break;
      }
    }
    return Invites.normalizeCode(chars.join(""));
  }

  #newOwner() {
    return "itnory_" + [...this.random(16)]
      .map(b => b.toString(16).padStart(2, "0")).join("");
  }

  async #row(code) {
    const { results } = await this.db.prepare(
      `SELECT code, email, created_at, expires_at, redeemed_at
       FROM itnory_invites WHERE code = ?`).bind(code).all();
    return results[0] ?? null;
  }

  // Issue an invite code for a waitlisted email. One active invite per
  // email, enforced by the partial unique index itnory_invites_one_active:
  // INSERT OR REPLACE atomically supersedes any previous unredeemed code
  // for the email, so concurrent issues can never strand the invitee
  // without a working code or leave two active codes behind. Redeemed
  // rows never conflict with the partial index and stay for audit.
  // Codes collide with negligible probability (~78 bits); the read-back
  // check redraws on collision. Residual risk: a PK collision inside the
  // check-then-insert window would let OR REPLACE overwrite the other
  // row — accepted at ~2^-78 per issue.
  async issue(email, { ttlMs = this.ttlMs } = {}) {
    email = Invites.normalizeEmail(email);
    if (!email) throw new InviteError(400, "Valid email required");
    if (!Number.isInteger(ttlMs) || ttlMs < MIN_TTL_MS || ttlMs > MAX_TTL_MS)
      throw new InviteError(400,
        `ttlMs must be an integer between ${MIN_TTL_MS} and ${MAX_TTL_MS}`);
    await this.init();
    const onList = await this.db.prepare(
      "SELECT email FROM itnory_waitlist WHERE email = ?").bind(email).all();
    if (!onList.results.length)
      throw new InviteError(400, "email not on waitlist");
    // One clock reading for both timestamps, so expires_at - created_at
    // is exactly ttlMs even if the clock ticks mid-request.
    const issuedAt = this.now();
    const createdAt = this.#iso(issuedAt);
    const expiresAt = this.#iso(issuedAt + ttlMs);
    let code = null;
    for (let attempt = 0; attempt < 3 && code === null; attempt++) {
      const candidate = this.#newCode();
      if (await this.#row(candidate)) continue; // collision: redraw
      try {
        await this.db.prepare(
          `INSERT OR REPLACE INTO itnory_invites
           (code, email, created_at, expires_at) VALUES (?, ?, ?, ?)`)
          .bind(candidate, email, createdAt, expiresAt).run();
        code = candidate;
      } catch (e) {
        // Only a racing identical insert is retryable; anything else
        // is a real storage error and must surface.
        if (await this.#row(candidate)) continue;
        throw e;
      }
    }
    if (code === null) throw new Error("could not allocate an invite code");
    return { code, email, created_at: createdAt, expires_at: expiresAt };
  }

  // The waitlist with each email's latest invite, for the admin view.
  async listWaitlist() {
    await this.init();
    const { results } = await this.db.prepare(
      `SELECT w.email, w.created_at AS joined_at,
              i.code, i.expires_at, i.redeemed_at, i.created_at AS invited_at
       FROM itnory_waitlist w
       LEFT JOIN itnory_invites i ON i.email = w.email
       ORDER BY w.created_at, w.email, i.created_at, i.code`).all();
    const byEmail = new Map();
    for (const row of results) {
      let entry = byEmail.get(row.email);
      if (!entry) {
        entry = { email: row.email, created_at: row.joined_at, invite: null };
        byEmail.set(row.email, entry);
      }
      if (row.code)
        entry.invite = { code: row.code, expires_at: row.expires_at,
          redeemed_at: row.redeemed_at };
    }
    return [...byEmail.values()];
  }

  #checkRedeemable(row, email) {
    if (row.redeemed_at)
      throw new InviteError(409, "invite code already redeemed");
    if (Date.parse(row.expires_at) <= this.now())
      throw new InviteError(410, "invite code expired");
    if (row.email !== email)
      throw new InviteError(400, "email does not match invite");
  }

  // The account an email redeems into. One email maps to one owner for
  // life: the first redemption mints a random owner id, and any later
  // code issued to the same email redeems into that same account, so a
  // re-issued code can never multiply the per-email beta credit. The
  // owner id stays random (never derived from the email) so it remains
  // an unguessable bearer credential.
  async #ownerForEmail(email) {
    const { results } = await this.db.prepare(
      `SELECT redeemed_by FROM itnory_invites
       WHERE email = ? AND redeemed_by IS NOT NULL
       ORDER BY created_at, code LIMIT 1`).bind(email).all();
    return results[0]?.redeemed_by ?? null;
  }

  // Consume a code exactly once. The UPDATE only matches an unredeemed,
  // unexpired row, so two concurrent redemptions of the same code cannot
  // both succeed; the preceding SELECT only serves error reporting and
  // never guards the write. The email must match the invite so a leaked
  // code alone does not redeem. A code already redeemed stays burned
  // (409): account recovery after a lost response goes through an admin
  // re-issue, which redeems into the same email-bound account.
  //
  // Known limitation: the email->owner binding read can be served stale
  // by a D1 read replica, which could mint a second owner for an email
  // whose first redemption is not yet visible. The guarded UPDATE keeps
  // same-code races correct regardless; closing the replica window
  // needs first-primary sessions (withSession), out of scope here.
  async redeem(code, email) {
    code = Invites.normalizeCode(code);
    email = Invites.normalizeEmail(email);
    if (!code) throw new InviteError(400, "invalid invite code");
    if (!email) throw new InviteError(400, "Valid email required");
    await this.init();
    const row = await this.#row(code);
    if (!row) throw new InviteError(400, "invalid invite code");
    this.#checkRedeemable(row, email);
    // Bind to the account this email already owns, if any; otherwise
    // mint a fresh owner id (discarded harmlessly if the claim loses a
    // race).
    const owner = await this.#ownerForEmail(email) ?? this.#newOwner();
    const redeemedAt = this.#iso();
    const result = await this.db.prepare(
      `UPDATE itnory_invites SET redeemed_at = ?, redeemed_by = ?
       WHERE code = ? AND redeemed_at IS NULL AND expires_at > ?`)
      .bind(redeemedAt, owner, code, this.#iso()).run();
    if (changesOf(result) !== 1) {
      // Lost a race or the row changed under us: report current state.
      const current = await this.#row(code);
      if (!current) throw new InviteError(400, "invalid invite code");
      this.#checkRedeemable(current, email);
      throw new InviteError(409, "invite code already redeemed");
    }
    return { code, email, owner, redeemed_at: redeemedAt };
  }
}

// Constant-time secret comparison via SHA-256 digests: the comparison
// loop runs a fixed 32 iterations regardless of input lengths, removing
// the loop-count length leak of a direct byte-wise compare. Digest
// computation itself still scales with input length (industry-accepted
// residual). Web Crypto is available in both the Worker runtime and
// Node (node:crypto is not).
export async function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const [da, db] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const xa = new Uint8Array(da);
  const xb = new Uint8Array(db);
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= xa[i] ^ xb[i];
  return diff === 0;
}

const NO_STORE = { "Cache-Control": "no-store" };
const json = (data, status = 200) =>
  Response.json(data, { status, headers: NO_STORE });

function bearerOf(req) {
  return /^Bearer (.+)$/.exec(req.headers.get("authorization") ?? "")?.[1]?.trim() ?? null;
}

async function parseBody(req) {
  const type = req.headers.get("content-type") ?? "";
  if (/^(application\/x-www-form-urlencoded|multipart\/form-data)/i.test(type)) {
    const form = await req.formData();
    return Object.fromEntries(form.entries());
  }
  const raw = await req.text();
  if (!raw.trim()) return {};
  const parsed = JSON.parse(raw);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new InviteError(400, "Expected JSON object");
  return parsed;
}

// One Invites per D1 binding, mirroring the Worker's provider cache, so
// the schema DDL runs once per binding instead of once per request.
const invitesCache = new WeakMap();
function getInvites(db) {
  let pending = invitesCache.get(db);
  if (!pending) {
    pending = new Invites(db).init().catch(err => {
      invitesCache.delete(db);
      throw err;
    });
    invitesCache.set(db, pending);
  }
  return pending;
}

export async function handleAdmin(req, env, pathname) {
  // Unconfigured admin routes answer 401 exactly like a wrong token:
  // the response must not reveal whether ADMIN_TOKEN is set at all.
  const expected = typeof env.ADMIN_TOKEN === "string"
    ? env.ADMIN_TOKEN.trim() : "";
  const token = bearerOf(req);
  if (!expected || token === null || !await safeEqual(token, expected))
    return json({ error: "unauthorized" }, 401);
  if (!env.DB) return json({ error: "Storage unavailable" }, 503);
  try {
    const invites = await getInvites(env.DB);
    if (req.method === "GET" && pathname === "/api/admin/waitlist")
      return json({ waitlist: await invites.listWaitlist() });
    if (req.method === "POST" && pathname === "/api/admin/invites") {
      let body;
      try {
        body = await parseBody(req);
      } catch {
        return json({ error: "Invalid request" }, 400);
      }
      // Form-encoded posts carry ttlMs as a string; JSON clients send a
      // number. Coerce digit strings at the boundary, keep Invites strict.
      let ttlMs = body.ttlMs;
      if (typeof ttlMs === "string" && /^\d+$/.test(ttlMs.trim()))
        ttlMs = Number(ttlMs.trim());
      return json(await invites.issue(body.email, { ttlMs }), 201);
    }
    return json({ error: "not found" }, 404);
  } catch (e) {
    if (e instanceof InviteError) return json({ error: e.message }, e.status);
    // Never leak internals (SQL errors, stack traces) to callers.
    return json({ error: "Internal error" }, 500);
  }
}

// One Metering per D1 binding, mirroring the Worker's provider cache.
const meterings = new WeakMap();
function getMetering(db) {
  let pending = meterings.get(db);
  if (!pending) {
    pending = new Metering(d1Driver(db)).init().catch(err => {
      meterings.delete(db);
      throw err;
    });
    meterings.set(db, pending);
  }
  return pending;
}

export async function handleRedeem(req, env) {
  if (!env.DB) return json({ error: "Storage unavailable" }, 503);
  let body;
  try {
    body = await parseBody(req);
  } catch {
    return json({ error: "Invalid request" }, 400);
  }
  let redemption;
  try {
    const invites = await getInvites(env.DB);
    redemption = await invites.redeem(body.code, body.email);
  } catch (e) {
    if (e instanceof InviteError) return json({ error: e.message }, e.status);
    // Never leak internals (SQL errors, stack traces) to callers.
    return json({ error: "Internal error" }, 500);
  }
  // Claim first, then grant. The owner is either freshly minted or the
  // email's existing account (re-issued code). The ledger pre-check
  // handles the common re-issue path without coupling to error text;
  // the tolerant catch covers a lost grant race. Any other grant error
  // surfaces as a 500 with the code consumed; an admin re-issue lets
  // the invitee redeem into the same account again. A lagging read
  // replica can still turn the read-back into a 500 (known limitation,
  // see redeem()).
  let grant, creditGranted;
  try {
    const metering = await getMetering(env.DB);
    const existing = (await metering.listLedger(redemption.owner))
      .find(entry => entry.kind === "beta_grant");
    if (existing) {
      grant = existing;
      creditGranted = false;
    } else {
      try {
        grant = await metering.grantBetaCredit(redemption.owner);
        creditGranted = true;
      } catch (e) {
        // Lost a grant race with a concurrent redeem of the same
        // account: read the winner's grant back.
        if (!/already granted/.test(e.message)) throw e;
        grant = (await metering.listLedger(redemption.owner))
          .find(entry => entry.kind === "beta_grant");
        if (!grant) throw new Error("beta grant missing from ledger");
        creditGranted = false;
      }
    }
  } catch {
    return json({ error: "Internal error" }, 500);
  }
  return json({
    ok: true,
    access_token: redemption.owner,
    email: redemption.email,
    credit_micros: grant.amount_micros,
    credit_usd: grant.amount_micros / MICROS_PER_USD,
    credit_expires_at: grant.expires_at,
    credit_granted: creditGranted,
    redeemed_at: redemption.redeemed_at,
  });
}
