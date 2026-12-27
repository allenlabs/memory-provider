// Cloudflare D1: pass the Worker binding (env.DB).
import { SqlDriver } from "./sql.mjs";

export function d1Driver(db) {
  return new SqlDriver({
    exec: async sql => db.prepare(sql).run(),
    run: async (sql, params) => db.prepare(sql).bind(...params).run(),
    all: async (sql, params) =>
      (await db.prepare(sql).bind(...params).all()).results,
  });
}
