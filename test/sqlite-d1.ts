import type { SQLInputValue } from "node:sqlite";
import { applyMigrations } from "./d1-migrations";

/**
 * The parts of D1 that counting uses, on the SQLite inside Node. For tables of thousands of cases,
 * which would take minutes through Miniflare; everything else is tested on the real one.
 */
export async function sqliteD1(): Promise<D1Database> {
  // Here, so that a Node without it fails only the tests that need it.
  const { DatabaseSync } = await import("node:sqlite"),
    db = new DatabaseSync(":memory:"),
    known = new Map<string, ReturnType<typeof db.prepare>>();
  const prepare = (sql: string, values: SQLInputValue[] = []) => {
    const run = () => {
      const statement = known.get(sql) ?? db.prepare(sql);
      known.set(sql, statement);
      return { results: statement.all(...values), success: true, meta: {} };
    };
    return {
      bind: (...more: SQLInputValue[]) => prepare(sql, more),
      now: run,
      all: async () => run(),
      run: async () => run(),
      first: async (column?: string) => {
        const row = run().results[0] as Record<string, unknown> | undefined;
        return row ? (column ? row[column] : row) : null;
      },
    };
  };
  const d1 = {
    prepare: (sql: string) => prepare(sql),
    exec: async (sql: string) => db.exec(sql),
    /** One transaction, undone as a whole. Nothing else can run in between, because nothing here waits. */
    batch: async (statements: { now(): unknown }[]) => {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.now());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
  };
  await applyMigrations(d1);
  return d1 as unknown as D1Database;
}
