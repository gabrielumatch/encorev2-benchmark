import "server-only";
import { DatabaseSync } from "node:sqlite";
import { resolve } from "node:path";

// The results database written by `bm load` (results/bench.db at the repo
// root). `bm ui` passes its path in BENCH_DB; read-only, so the dashboard
// can never change the history.
export const dbPath = process.env.BENCH_DB ?? resolve(process.cwd(), "..", "results", "bench.db");

export function query<T>(sql: string, ...params: (string | number | null)[]): T[] {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare(sql).all(...params) as T[];
  } finally {
    db.close();
  }
}
