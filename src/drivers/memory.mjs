export class MemoryDriver {
  constructor() { this.records = new Map(); this.grants = new Map();
                  this.exposures = []; }
  async init() {}
  async putRecord(r) { this.records.set(r.id, structuredClone(r)); }
  async getRecord(id) { const r = this.records.get(id);
    return r ? structuredClone(r) : null; }
  async listRecords(owner) { return [...this.records.values()]
    .filter(r => r.owner === owner).map(r => structuredClone(r)); }
  async putGrant(g) { this.grants.set(g.id, structuredClone(g)); }
  async getGrant(id) { const g = this.grants.get(id);
    return g ? structuredClone(g) : null; }
  async listGrants(owner) { return [...this.grants.values()]
    .filter(g => g.owner === owner).map(g => structuredClone(g)); }
  async addExposure(e) { this.exposures.push(structuredClone(e)); }
  async listExposures(id) { return this.exposures
    .filter(e => e.record_id === id).map(e => structuredClone(e)); }
}
