// Shared SQL driver over a minimal executor:
//   exec(sql)                 DDL
//   run(sql, params)          INSERT/UPDATE, params positional
//   all(sql, params)          -> rows[]
// placeholder(i) renders the i-th bind marker (? for SQLite/D1, $i for PG).
import { SCHEMA } from "./interface.mjs";
import { randomUUID } from "node:crypto";

export class SqlDriver {
  constructor({ exec, run, all, placeholder = () => "?" }) {
    Object.assign(this, { exec, run, all, placeholder });
  }
  #ph(n) { return Array.from({ length: n }, (_, i) => this.placeholder(i + 1)).join(","); }
  async init() { for (const stmt of SCHEMA) await this.exec(stmt); }

  async insertRecord(r) { return this.putRecord(r, true); }
  async putRecord(r, insertOnly = false) {
    const params = [r.id, r.owner, r.profile, r.status, r.supersedes, r.created_at,
       JSON.stringify(r)];
    const sql = `INSERT INTO ams_records (id,owner,profile,status,supersedes,created_at,data)
       VALUES (${this.#ph(7)})
       ON CONFLICT(id)`;
    if (insertOnly)
      return (await this.all(sql + " DO NOTHING RETURNING id", params)).length > 0;
    await this.run(sql + " DO UPDATE SET status=excluded.status, data=excluded.data", params);
  }
  async getRecord(id) {
    const rows = await this.all(
      `SELECT data FROM ams_records WHERE id=${this.placeholder(1)}`, [id]);
    return rows[0] ? JSON.parse(rows[0].data) : null;
  }
  async listRecords(owner) {
    const rows = await this.all(
      `SELECT data FROM ams_records WHERE owner=${this.placeholder(1)}`, [owner]);
    return rows.map(r => JSON.parse(r.data));
  }
  async insertGrant(g) { return this.putGrant(g, true); }
  async putGrant(g, insertOnly = false) {
    const params = [g.id, g.owner, g.kind, g.revoked ? 1 : 0, g.expires_at,
       JSON.stringify(g)];
    const sql = `INSERT INTO ams_grants (id,owner,kind,revoked,expires_at,data)
       VALUES (${this.#ph(6)})
       ON CONFLICT(id)`;
    if (insertOnly)
      return (await this.all(sql + " DO NOTHING RETURNING id", params)).length > 0;
    await this.run(sql + " DO UPDATE SET revoked=excluded.revoked, data=excluded.data", params);
  }
  async getGrant(id) {
    const rows = await this.all(
      `SELECT data FROM ams_grants WHERE id=${this.placeholder(1)}`, [id]);
    return rows[0] ? JSON.parse(rows[0].data) : null;
  }
  async listGrants(owner) {
    const rows = await this.all(
      `SELECT data FROM ams_grants WHERE owner=${this.placeholder(1)}`, [owner]);
    return rows.map(r => JSON.parse(r.data));
  }
  async addExposure(e) {
    await this.run(
      `INSERT INTO ams_exposures (id,record_id,owner,created_at,data)
       VALUES (${this.#ph(5)})`,
      [randomUUID(), e.record_id ?? null, e.owner ?? null,
       e.at ?? new Date().toISOString(), JSON.stringify(e)]);
  }
  async listExposures(recordId) {
    const rows = await this.all(
      `SELECT data FROM ams_exposures WHERE record_id=${this.placeholder(1)}`,
      [recordId]);
    return rows.map(r => JSON.parse(r.data));
  }
  async addUsage(e) {
    await this.run(
      `INSERT INTO ams_usage (id,owner,kind,created_at,data)
       VALUES (${this.#ph(5)})`,
      [e.id ?? randomUUID(), e.owner, e.kind,
       e.at ?? e.created_at ?? new Date().toISOString(), JSON.stringify(e)]);
  }
  async listUsage(owner) {
    const rows = await this.all(
      `SELECT data FROM ams_usage WHERE owner=${this.placeholder(1)}`, [owner]);
    return rows.map(r => JSON.parse(r.data));
  }
  async addLedgerEntry(e) {
    await this.run(
      `INSERT INTO ams_ledger (id,owner,kind,created_at,data)
       VALUES (${this.#ph(5)})`,
      [e.id ?? randomUUID(), e.owner, e.kind,
       e.at ?? e.created_at ?? new Date().toISOString(), JSON.stringify(e)]);
  }
  async insertLedgerEntry(e) {
    const rows = await this.all(
      `INSERT INTO ams_ledger (id,owner,kind,created_at,data)
       VALUES (${this.#ph(5)})
       ON CONFLICT(id) DO NOTHING RETURNING id`,
      [e.id ?? randomUUID(), e.owner, e.kind,
       e.at ?? e.created_at ?? new Date().toISOString(), JSON.stringify(e)]);
    return rows.length > 0;
  }
  async listLedger(owner) {
    const rows = await this.all(
      `SELECT data FROM ams_ledger WHERE owner=${this.placeholder(1)}`, [owner]);
    return rows.map(r => JSON.parse(r.data));
  }
}
