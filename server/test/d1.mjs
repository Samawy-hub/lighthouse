/** Stands in for Cloudflare D1 in tests, over node:sqlite, with every migration applied. */

import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS = new URL('../migrations/', import.meta.url);

function toSqlite(value) {
  if (value === undefined) throw new Error("D1_TYPE_ERROR: Type 'undefined' not supported");
  return typeof value === 'boolean' ? Number(value) : value;
}

export function openD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(new URL(file, MIGRATIONS), 'utf8'));
  }
  const totalChanges = () => sqlite.prepare('SELECT total_changes() AS n').get().n;

  function execute({ sql, values }) {
    try {
      // SQLite takes a missing value as NULL; D1 refuses it.
      const wanted = sql.match(/\?/g)?.length ?? 0;
      if (values.length !== wanted) throw new Error(`Wrong number of parameter bindings: ${values.length} for ${wanted}`);
      const before = totalChanges();
      const results = sqlite.prepare(sql).all(...values).map((row) => ({ ...row }));
      return { success: true, results, meta: { changes: totalChanges() - before } };
    } catch (error) {
      throw new Error(`D1_ERROR: ${error.message}`);
    }
  }

  const statement = (sql, values = []) => ({
    sql,
    values,
    bind: (...next) => statement(sql, next.map(toSqlite)),
    run: async () => execute({ sql, values }),
    all: async () => execute({ sql, values }),
    async first(column) {
      const row = execute({ sql, values }).results[0];
      if (!row) return null;
      return column === undefined ? row : row[column];
    },
  });

  return {
    prepare: (sql) => statement(sql),
    async batch(statements) {
      sqlite.exec('BEGIN');
      try {
        const results = statements.map(execute);
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
