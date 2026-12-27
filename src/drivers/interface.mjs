// Storage driver contract. Every component above this layer is
// platform-agnostic: swap the driver, keep the schema and semantics.
//
// A driver implements:
//   init()                          create schema if missing
//   insertRecord(record)            insert only if absent, return boolean
//   putRecord(record)               insert or replace by id
//   getRecord(id)                   -> record | null
//   listRecords(owner)              -> record[]
//   insertGrant(grant)            insert only if absent, return boolean
//   putGrant(grant)                 insert or replace by id
//   getGrant(id)                    -> grant | null
//   listGrants(owner)               -> grant[]
//   addExposure(event)
//   listExposures(recordId)         -> event[]
//   addUsage(event)                 append a metering usage event
//   listUsage(owner)                -> event[]
//   addLedgerEntry(entry)           append a credit ledger entry
//   insertLedgerEntry(entry)        insert only if absent, return boolean
//   listLedger(owner)               -> entry[]
//
// Records, grants, usage events, and ledger entries are stored as JSON
// in a `data` column plus indexed envelope columns. The schema is
// identical on SQLite/D1 and PostgreSQL, so a deployment can move
// D1 -> PostgreSQL by changing the driver and copying rows.
export const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS ams_records (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL, profile TEXT NOT NULL,
     status TEXT NOT NULL, supersedes TEXT, created_at TEXT NOT NULL,
     data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ams_records_owner ON ams_records(owner)`,
  `CREATE TABLE IF NOT EXISTS ams_grants (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
     revoked INTEGER NOT NULL DEFAULT 0, expires_at TEXT,
     data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ams_grants_owner ON ams_grants(owner)`,
  `CREATE TABLE IF NOT EXISTS ams_exposures (
     id TEXT PRIMARY KEY, record_id TEXT, owner TEXT,
     created_at TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS ams_usage (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
     created_at TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ams_usage_owner ON ams_usage(owner)`,
  `CREATE TABLE IF NOT EXISTS ams_ledger (
     id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL,
     created_at TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS ams_ledger_owner ON ams_ledger(owner)`,
];
