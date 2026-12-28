// One implementation, three AMS profiles, any storage driver.
// Profile is a property of each record and grant, enforced here:
// - sealed: ciphertext only, plaintext rejected
// - share: ciphertext only, readable by grantee under a Share grant
// - assist: plaintext allowed only under an active Assist grant
import { randomUUID } from "node:crypto";
import { MemoryDriver } from "./drivers/memory.mjs";
import {
  isValidConnectorGrantee,
  validateConnectorPlaintextGrant,
} from "./connectors/plaintext.mjs";
import {
  resolveProviderMode,
  requiredModeForProfile,
  assertNotPortalMode,
  assertModeAllowsOperation,
  assertModeAllowsProfile,
} from "./mode.mjs";

function searchableContent(content) {
  if (content === null || content === undefined) return null;
  if (typeof content === "string") return content;
  if (typeof content === "number" || typeof content === "boolean") return String(content);
  if (typeof content === "object") {
    const values = [];
    const keys = [];
    const stack = [content];
    const seen = new Set();
    while (stack.length) {
      const cur = stack.pop();
      if (cur === null || cur === undefined) continue;
      if (typeof cur === "string") {
        values.push(cur);
      } else if (typeof cur === "number" || typeof cur === "boolean") {
        values.push(String(cur));
      } else if (typeof cur === "object") {
        if (seen.has(cur)) continue;
        seen.add(cur);
        if (Array.isArray(cur)) {
          for (let i = cur.length - 1; i >= 0; i--) stack.push(cur[i]);
        } else {
          const entries = Object.entries(cur);
          for (const [k] of entries) keys.push(k);
          for (let i = entries.length - 1; i >= 0; i--) stack.push(entries[i][1]);
        }
      }
    }
    return `${values.join(" ")}\n${keys.join(" ")}`;
  }
  return String(content);
}

function toEnvelope(rec) {
  return {
    id: rec.id,
    owner: rec.owner,
    profile: rec.profile,
    type: rec.type,
    provenance: rec.provenance,
    derived_from: rec.derived_from,
    supersedes: rec.supersedes,
    status: rec.status,
    created_at: rec.created_at,
  };
}

export function parseListQuery(searchParams) {
  const opts = {};
  if (searchParams.has("query")) opts.query = searchParams.get("query");
  if (searchParams.has("q")) opts.q = searchParams.get("q");
  if (searchParams.has("status")) opts.status = searchParams.get("status");
  if (searchParams.has("type")) opts.type = searchParams.get("type");
  if (searchParams.has("profile")) opts.profile = searchParams.get("profile");
  if (searchParams.has("limit")) {
    const raw = searchParams.get("limit");
    if (!/^\d+$/.test(raw) || Number(raw) <= 0) {
      throw new Error("limit must be a positive integer");
    }
    opts.limit = Number(raw);
  }
  if (searchParams.has("offset")) {
    const raw = searchParams.get("offset");
    if (!/^\d+$/.test(raw)) {
      throw new Error("offset must be a non-negative integer");
    }
    opts.offset = Number(raw);
  }
  return opts;
}

export class Provider {
  // Hard limits per user, tunable per deployment. maxRecordBytes measures
  // the stored record as serialized JSON. Pass Infinity to disable a limit.
  constructor(driver = new MemoryDriver(), {
    maxRecordsPerUser = 10000,
    maxRecordBytes = 256 * 1024,
    mode = null,
    env = {},
  } = {}) {
    this.db = driver;
    this.maxRecordsPerUser = maxRecordsPerUser;
    this.maxRecordBytes = maxRecordBytes;
    this.mode = resolveProviderMode(mode ?? env);
    this.modeEnv = env;
  }
  async init() { await this.db.init(); return this; }

  // Enforced before any write: forgotten records are tombstones and do
  // not count toward the per-user record cap.
  async #checkLimits(owner, rec) {
    const size = new TextEncoder().encode(JSON.stringify(rec)).length;
    if (size > this.maxRecordBytes)
      throw new Error(`record too large: ${size} bytes exceeds the ` +
        `${this.maxRecordBytes}-byte limit`);
    const count = (await this.db.listRecords(owner))
      .filter(r => r.status !== "forgotten").length;
    if (count >= this.maxRecordsPerUser)
      throw new Error(`record count limit reached: at most ` +
        `${this.maxRecordsPerUser} records per user`);
  }

  async #activeGrant(owner, kind, recordId) {
    const now = Date.now();
    return (await this.db.listGrants(owner)).find(g =>
      g.kind === kind && !g.revoked && g.active !== false &&
      (!g.expires_at || Date.parse(g.expires_at) > now) &&
      (g.scope === "all" || g.scope.includes(recordId)));
  }

  async createGrant(owner, input = {}) {
    assertModeAllowsOperation(this.mode, "connected", "grant creation", this.modeEnv);
    const { kind, grantee, scope, expires_at = null } = input ?? {};
    if (!["share", "assist", "training", "connector_plaintext"].includes(kind))
      throw new Error("kind must be share, assist, training, or connector_plaintext");
    let finalGrantee = grantee;
    let finalScope = scope === undefined ? "all" : scope;
    let finalExpiresAt = expires_at;
    if (kind === "connector_plaintext") {
      const validated = validateConnectorPlaintextGrant({ grantee, scope, expires_at });
      finalGrantee = validated.grantee;
      finalScope = validated.scope;
      finalExpiresAt = validated.expires_at;
    } else {
      if (!(finalScope === "all" || (Array.isArray(finalScope) &&
          finalScope.every(id => typeof id === "string" && id.trim().length > 0)))) {
        throw new Error('grant scope must be "all" or an array of record IDs');
      }
      if (finalExpiresAt !== null &&
          (typeof finalExpiresAt !== "string" || !Number.isFinite(Date.parse(finalExpiresAt)))) {
        throw new Error("grant expires_at must be a valid ISO timestamp or null");
      }
    }
    const grant = { id: randomUUID(), owner, kind, grantee: finalGrantee,
      scope: finalScope, expires_at: finalExpiresAt, revoked: false,
      created_at: new Date().toISOString() };
    await this.db.putGrant(grant);
    return grant;
  }

  async revokeGrant(owner, id) {
    assertModeAllowsOperation(this.mode, "connected", "grant revocation", this.modeEnv);
    const g = await this.db.getGrant(id);
    if (!g || g.owner !== owner) throw new Error("grant not found");
    g.revoked = true;
    await this.db.putGrant(g);
    return g;
  }

  async add(owner, { profile = "sealed", content = null, ciphertext = null,
               type = "fact", provenance, derived_from = [] } = {}) {
    assertNotPortalMode(this.mode, "record write", this.modeEnv);
    assertModeAllowsProfile(this.mode, profile, this.modeEnv, `${profile} record write`);
    if (!provenance?.source) throw new Error("provenance.source required");
    if (profile === "sealed" || profile === "share") {
      if (content) throw new Error(`${profile} rejects plaintext`);
      if (!ciphertext) throw new Error(`${profile} requires ciphertext`);
    } else if (profile === "assist") {
      if (!content) throw new Error("assist requires content");
      if (!await this.#activeGrant(owner, "assist", null))
        throw new Error("assist requires an active Assist grant");
    } else throw new Error("unknown profile");
    const rec = { id: randomUUID(), owner, profile, content, ciphertext,
      type, provenance, derived_from, supersedes: null, status: "active",
      created_at: new Date().toISOString() };
    await this.#checkLimits(owner, rec);
    await this.db.putRecord(rec);
    if (profile === "assist") {
      await this.db.addExposure({ record_id: rec.id, kind: "assist-write",
        owner, at: new Date().toISOString() });
    }
    return rec;
  }

  async get(owner, id, asGrantee = null) {
    assertNotPortalMode(this.mode, "record read", this.modeEnv);
    if (asGrantee) {
      assertModeAllowsOperation(this.mode, "connected", "share grant read", this.modeEnv);
    }
    const rec = await this.db.getRecord(id);
    if (!rec || rec.status === "forgotten") return null;
    if (rec.owner === owner) {
      assertModeAllowsProfile(this.mode, rec.profile, this.modeEnv, `${rec.profile} record read`);
      return rec;
    }
    if (asGrantee && rec.profile === "share" &&
        (await this.#activeGrant(rec.owner, "share", id))?.grantee === asGrantee) {
      await this.db.addExposure({ record_id: id, kind: "share-read",
        owner: rec.owner, grantee: asGrantee, at: new Date().toISOString() });
      return rec;
    }
    return null;
  }

  async list(owner, options = {}) {
    assertNotPortalMode(this.mode, "record list", this.modeEnv);
    const {
      query,
      q,
      status = "active",
      type,
      profile,
      limit,
      offset,
    } = options ?? {};
    if (query !== undefined || q !== undefined) {
      assertModeAllowsOperation(this.mode, "connected", "assist plaintext search", this.modeEnv);
      throw new Error("content search is not supported on record list; use search()");
    }
    if (!["active", "superseded", "all"].includes(status)) {
      throw new Error('status must be "active", "superseded", or "all"');
    }
    if (profile !== undefined && profile !== null && profile !== "") {
      if (typeof profile !== "string") throw new Error("profile must be a string");
      assertModeAllowsProfile(this.mode, profile, this.modeEnv, `${profile} record list`);
    }
    if (limit !== undefined && (!Number.isInteger(limit) || limit <= 0)) {
      throw new Error("limit must be a positive integer");
    }
    if (offset !== undefined && (!Number.isInteger(offset) || offset < 0)) {
      throw new Error("offset must be a non-negative integer");
    }

    const records = await this.db.listRecords(owner);
    let filtered = records.filter(r => {
      if (r.status === "forgotten") return false;
      if (status !== "all" && r.status !== status) return false;
      if (this.mode) {
        const required = requiredModeForProfile(r.profile);
        if (required && required !== this.mode) return false;
      }
      if (type !== undefined && type !== null && type !== "" && r.type !== type) return false;
      if (profile !== undefined && profile !== null && profile !== "" && r.profile !== profile) return false;
      return true;
    });

    if (offset !== undefined || limit !== undefined) {
      const start = offset ?? 0;
      filtered = limit !== undefined
        ? filtered.slice(start, start + limit)
        : filtered.slice(start);
    }

    return filtered.map(toEnvelope);
  }

  async search(owner, query = "") {
    assertModeAllowsOperation(this.mode, "connected", "assist plaintext search", this.modeEnv);
    // Sealed/share records are ciphertext: server search covers assist
    // plaintext only. Client-side search handles the blind profiles.
    const q = String(query ?? "").toLowerCase();
    return (await this.db.listRecords(owner)).filter(r => {
      if (r.status !== "active" || r.profile !== "assist") return false;
      const text = searchableContent(r.content);
      return text !== null && text.toLowerCase().includes(q);
    });
  }

  async update(owner, id, patch) {
    assertNotPortalMode(this.mode, "record update", this.modeEnv);
    if (patch?.profile !== undefined) {
      assertModeAllowsProfile(this.mode, patch.profile, this.modeEnv, `${patch.profile} record update`);
    }
    const prev = await this.get(owner, id);
    if (!prev) throw new Error("record not found");
    const rec = { ...prev, ...patch, id: randomUUID(),
      supersedes: prev.id, status: "active",
      created_at: new Date().toISOString() };
    assertModeAllowsProfile(this.mode, rec.profile, this.modeEnv, `${rec.profile} record update`);
    if ((rec.profile === "sealed" || rec.profile === "share") && rec.content)
      throw new Error(`${rec.profile} rejects plaintext`);
    // Validate before any write: a rejected update must leave the
    // previous record untouched.
    await this.#checkLimits(owner, rec);
    prev.status = "superseded";
    await this.db.putRecord(prev);
    await this.db.putRecord(rec);
    return rec;
  }

  async forget(owner, id) {
    assertNotPortalMode(this.mode, "record forget", this.modeEnv);
    const all = await this.db.listRecords(owner);
    const byId = new Map(all.map(r => [r.id, r]));
    const target = byId.get(id);
    if (target && target.status !== "forgotten") {
      assertModeAllowsProfile(this.mode, target.profile, this.modeEnv, `${target.profile} record forget`);
    }
    const removed = [], queue = [id];
    while (queue.length) {
      const cur = queue.shift();
      const rec = byId.get(cur);
      if (!rec || rec.status === "forgotten") continue;
      rec.status = "forgotten"; rec.content = null; rec.ciphertext = null;
      await this.db.putRecord(rec);
      removed.push(cur);
      for (const r of all)
        if (r.derived_from.includes(cur)) queue.push(r.id);
    }
    return { forgotten: id, propagated_to: removed.slice(1),
             removed_count: removed.length };
  }

  async explain(owner, id) {
    assertNotPortalMode(this.mode, "record explain", this.modeEnv);
    const root = await this.db.getRecord(id);
    if (!root || root.owner !== owner) {
      return { chain: [], exposures: [] };
    }
    assertModeAllowsProfile(this.mode, root.profile, this.modeEnv, `${root.profile} record explain`);

    const chain = [];
    const seen = new Set();
    const queue = [root];
    while (queue.length) {
      const cur = queue.shift();
      if (!cur || cur.owner !== owner || seen.has(cur.id)) continue;
      assertModeAllowsProfile(this.mode, cur.profile, this.modeEnv, `${cur.profile} record explain`);
      seen.add(cur.id);
      chain.push({
        id: cur.id,
        profile: cur.profile,
        status: cur.status,
        provenance: cur.provenance,
        derived_from: cur.derived_from,
        supersedes: cur.supersedes,
        created_at: cur.created_at,
      });
      if (cur.supersedes && !seen.has(cur.supersedes)) {
        const prev = await this.db.getRecord(cur.supersedes);
        if (prev) queue.push(prev);
      }
      if (Array.isArray(cur.derived_from)) {
        for (const parentId of cur.derived_from) {
          if (parentId && !seen.has(parentId)) {
            const parent = await this.db.getRecord(parentId);
            if (parent) queue.push(parent);
          }
        }
      }
    }

    const exposures = (await this.db.listExposures(id))
      .filter(e => !e.owner || e.owner === owner);
    return { chain, exposures };
  }

  async exportAll(owner) {
    assertNotPortalMode(this.mode, "export", this.modeEnv);
    const records = [], grants = [], loss_report = [];
    for (const r of await this.db.listRecords(owner)) {
      if (r.status === "forgotten")
        loss_report.push({ type: "record", id: r.id, reason: "tombstone" });
      else records.push(r);
    }
    for (const g of await this.db.listGrants(owner)) {
      if (g.revoked)
        loss_report.push({ type: "grant", id: g.id, reason: "revoked" });
      else grants.push(g);
    }
    return { spec_version: "0.1", records, grants, loss_report };
  }

  async import(owner, bundle) { return this.importAll(owner, bundle); }

  async importAll(owner, bundle) {
    assertNotPortalMode(this.mode, "import", this.modeEnv);
    const { spec_version, records, grants = [], loss_report = [] } = bundle ?? {};
    if (spec_version !== "0.1" || !Array.isArray(records) ||
        !Array.isArray(grants) || !Array.isArray(loss_report))
      throw new Error("invalid or unsupported export bundle");

    if (this.mode) {
      for (const r of records) {
        if (r && typeof r === "object") {
          assertModeAllowsProfile(this.mode, r.profile, this.modeEnv, `${r.profile} record import`);
        }
      }
      if (grants.length > 0) {
        assertModeAllowsOperation(this.mode, "connected", "grant import", this.modeEnv);
      }
    }

    const report = [...loss_report];
    const result = { imported_records: 0, imported_grants: 0, loss_report: report };
    const deleted = new Set(), revoked = new Set();
    for (const loss of loss_report) {
      if (loss?.reason === "tombstone") deleted.add(loss.id);
      if (loss?.reason === "revoked") revoked.add(loss.id);
    }
    // Negative entries take precedence regardless of bundle order.
    for (const r of records)
      if (r?.status === "forgotten" || r?.status === "tombstone") deleted.add(r.id);
    for (const g of grants) if (g?.revoked) revoked.add(g.id);

    for (const r of records) {
      const id = r?.id;
      const skip = reason => report.push({ type: "record", id, reason });
      if (!id || typeof id !== "string" || r.owner !== owner) {
        skip("invalid_record"); continue;
      }
      if (deleted.has(id)) { skip("tombstone"); continue; }
      const validPayload = r.profile === "assist"
        ? (typeof r.content === "string"
            ? r.content.length > 0
            : r.content !== null && typeof r.content === "object")
        : ["sealed", "share"].includes(r.profile) && r.content == null && r.ciphertext;
      if (!validPayload || !["active", "superseded"].includes(r.status) ||
          !r.provenance?.source || !Array.isArray(r.derived_from) ||
          typeof r.created_at !== "string" ||
          (r.supersedes !== null && typeof r.supersedes !== "string")) {
        skip("invalid_record"); continue;
      }
      if (await this.db.insertRecord(r)) result.imported_records++;
      else {
        const existing = await this.db.getRecord(id);
        skip(existing?.owner === owner && existing.status === "forgotten"
          ? "tombstone" : "conflict");
      }
    }
    for (const g of grants) {
      const id = g?.id;
      const skip = reason => report.push({ type: "grant", id, reason });
      if (!id || typeof id !== "string" || g.owner !== owner) {
        skip("invalid_grant"); continue;
      }
      if (revoked.has(id)) { skip("revoked"); continue; }
      const validConnectorGrant = g.kind !== "connector_plaintext" || (
        isValidConnectorGrantee(g.grantee) &&
        (g.scope === "all" || (Array.isArray(g.scope) && g.scope.length > 0 &&
          g.scope.every(rid => typeof rid === "string" && rid.trim().length > 0)))
      );
      if (!["assist", "training", "share", "connector_plaintext"].includes(g.kind) ||
          !(g.scope === "all" || Array.isArray(g.scope)) ||
          (g.expires_at !== null && typeof g.expires_at !== "string") ||
          !validConnectorGrant) {
        skip("invalid_grant"); continue;
      }
      if (await this.db.insertGrant({ ...g, active: false, revoked: false })) {
        result.imported_grants++;
        report.push({ type: "grant", id, reason: "imported_inactive" });
      } else {
        const existing = await this.db.getGrant(id);
        skip(existing?.owner === owner && existing.revoked ? "revoked" : "conflict");
      }
    }
    return result;
  }
}
