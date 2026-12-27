export class MemoryDriver {
  constructor() { this.records = new Map(); this.grants = new Map();
                  this.exposures = []; this.usage = [];
                  this.ledger = new Map(); }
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
  async addUsage(e) { this.usage.push(structuredClone(e)); }
  async listUsage(owner) { return this.usage
    .filter(e => e.owner === owner).map(e => structuredClone(e)); }
  // Duplicate ids throw here and in SQL (PRIMARY KEY); insertLedgerEntry
  // is the insert-only variant, mirroring insertRecord/insertGrant.
  async addLedgerEntry(e) {
    if (this.ledger.has(e.id)) throw new Error("duplicate ledger entry id");
    this.ledger.set(e.id, structuredClone(e));
  }
  async insertLedgerEntry(e) {
    if (this.ledger.has(e.id)) return false;
    await this.addLedgerEntry(e);
    return true;
  }
  async listLedger(owner) { return [...this.ledger.values()]
    .filter(e => e.owner === owner).map(e => structuredClone(e)); }
}
