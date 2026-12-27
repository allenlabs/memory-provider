// One implementation, three AMS profiles. Profile is a property of each
// record and grant, enforced here at the boundary:
// - sealed: ciphertext only, plaintext rejected
// - share: ciphertext only, readable by grantee under a Share grant
// - assist: plaintext allowed only under an active Assist grant
import { randomUUID } from "node:crypto";

export class Provider {
  constructor() {
    this.records = new Map();   // id -> record
    this.grants = new Map();    // id -> grant
    this.exposures = [];        // append-only
  }

  #activeGrant(owner, kind, recordId) {
    const now = Date.now();
    return [...this.grants.values()].find(g =>
      g.owner === owner && g.kind === kind && !g.revoked &&
      (!g.expires_at || Date.parse(g.expires_at) > now) &&
      (g.scope === "all" || g.scope.includes(recordId)));
  }

  createGrant(owner, { kind, grantee, scope = "all", expires_at = null }) {
    if (!["share", "assist", "training"].includes(kind))
      throw new Error("kind must be share, assist, or training");
    const grant = { id: randomUUID(), owner, kind, grantee, scope,
      expires_at, revoked: false, created_at: new Date().toISOString() };
    this.grants.set(grant.id, grant);
    return grant;
  }

  revokeGrant(owner, id) {
    const g = this.grants.get(id);
    if (!g || g.owner !== owner) throw new Error("grant not found");
    g.revoked = true;
    return g;
  }

  add(owner, { profile = "sealed", content = null, ciphertext = null,
               type = "fact", provenance, derived_from = [] }) {
    if (!provenance?.source) throw new Error("provenance.source required");
    if (profile === "sealed" || profile === "share") {
      if (content) throw new Error(`${profile} rejects plaintext`);
      if (!ciphertext) throw new Error(`${profile} requires ciphertext`);
    } else if (profile === "assist") {
      if (!content) throw new Error("assist requires content");
      if (!this.#activeGrant(owner, "assist", null))
        throw new Error("assist requires an active Assist grant");
      this.exposures.push({ record_id: null, kind: "assist-write",
        owner, at: new Date().toISOString() });
    } else throw new Error("unknown profile");
    const rec = { id: randomUUID(), owner, profile, content, ciphertext,
      type, provenance, derived_from, supersedes: null, status: "active",
      created_at: new Date().toISOString() };
    this.records.set(rec.id, rec);
    return rec;
  }

  get(owner, id, asGrantee = null) {
    const rec = this.records.get(id);
    if (!rec || rec.status === "forgotten") return null;
    if (rec.owner === owner) return rec;
    if (asGrantee && rec.profile === "share" &&
        this.#activeGrant(rec.owner, "share", id)?.grantee === asGrantee) {
      this.exposures.push({ record_id: id, kind: "share-read",
        grantee: asGrantee, at: new Date().toISOString() });
      return rec;
    }
    return null;
  }

  search(owner, query) {
    // Sealed/share records are ciphertext: server search covers assist
    // plaintext only. Client-side search handles the blind profiles.
    const q = query.toLowerCase();
    return [...this.records.values()].filter(r =>
      r.owner === owner && r.status === "active" &&
      r.profile === "assist" && r.content.toLowerCase().includes(q));
  }

  update(owner, id, patch) {
    const prev = this.get(owner, id);
    if (!prev) throw new Error("record not found");
    prev.status = "superseded";
    const rec = { ...prev, ...patch, id: randomUUID(),
      supersedes: prev.id, status: "active",
      created_at: new Date().toISOString() };
    if ((rec.profile === "sealed" || rec.profile === "share") && rec.content)
      throw new Error(`${rec.profile} rejects plaintext`);
    this.records.set(rec.id, rec);
    return rec;
  }

  forget(owner, id) {
    const removed = [], queue = [id];
    while (queue.length) {
      const cur = queue.shift();
      const rec = this.records.get(cur);
      if (!rec || rec.owner !== owner || rec.status === "forgotten") continue;
      rec.status = "forgotten"; rec.content = null; rec.ciphertext = null;
      removed.push(cur);
      for (const r of this.records.values())
        if (r.derived_from.includes(cur)) queue.push(r.id);
    }
    return { forgotten: id, propagated_to: removed.slice(1),
             removed_count: removed.length };
  }

  explain(owner, id) {
    const chain = []; let cur = this.records.get(id);
    while (cur && cur.owner === owner) {
      chain.push({ id: cur.id, profile: cur.profile, status: cur.status,
        provenance: cur.provenance, derived_from: cur.derived_from });
      cur = cur.supersedes ? this.records.get(cur.supersedes) : null;
    }
    return { chain,
      exposures: this.exposures.filter(e => e.record_id === id) };
  }

  exportAll(owner) {
    const records = [...this.records.values()]
      .filter(r => r.owner === owner && r.status !== "forgotten");
    return { spec_version: "0.1", records,
             loss_report: [] }; // nothing dropped in this implementation
  }
}
