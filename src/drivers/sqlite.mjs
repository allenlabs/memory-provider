// SQLite via node:sqlite — same SQL dialect family as Cloudflare D1.
import { DatabaseSync } from "node:sqlite";
import { SqlDriver } from "./sql.mjs";

export function sqliteDriver(path = ":memory:") {
  const db = new DatabaseSync(path);
  return new SqlDriver({
    exec: async sql => db.exec(sql),
    run: async (sql, params) => db.prepare(sql).run(...params),
    all: async (sql, params) => db.prepare(sql).all(...params),
  });
}
