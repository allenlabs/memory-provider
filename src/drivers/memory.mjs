export class MemoryDriver {
  constructor() { this.records = new Map(); this.grants = new Map();
                  this.exposures = []; }
  async init() {}
  async insertRecord(r) {
    if (this.records.has(r.id)) return false;
    await this.putRecord(r);
    return true;
  }
  async putRecord(r) { this.records.set(r.id, structuredClone(r)); }
  async getRecord(id) { const r = this.records.get(id);
    return r ? structuredClone(r) : null; }
  async listRecords(owner) { return [...this.records.values()]
    .filter(r => r.owner === owner).map(r => structuredClone(r)); }
  async insertGrant(g) {
    if (this.grants.has(g.id)) return false;
    await this.putGrant(g);
    return true;
  }
  async putGrant(g) { this.grants.set(g.id, structuredClone(g)); }
  async getGrant(id) { const g = this.grants.get(id);
    return g ? structuredClone(g) : null; }
  async listGrants(owner) { return [...this.grants.values()]
    .filter(g => g.owner === owner).map(g => structuredClone(g)); }
  async addExposure(e) { this.exposures.push(structuredClone(e)); }
  async listExposures(id) { return this.exposures
    .filter(e => e.record_id === id).map(e => structuredClone(e)); }
}
