// PostgreSQL: pass a pg Pool/Client (any object with query(sql, params)
// returning { rows }). No hard dependency on the pg package.
import { SqlDriver } from "./sql.mjs";

export function postgresDriver(client) {
  return new SqlDriver({
    exec: async sql => client.query(sql),
    run: async (sql, params) => client.query(sql, params),
    all: async (sql, params) => (await client.query(sql, params)).rows,
    placeholder: i => `$${i}`,
  });
}
