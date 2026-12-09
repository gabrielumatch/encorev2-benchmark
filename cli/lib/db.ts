import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { cpus, totalmem } from "node:os";
import { dirname, join } from "node:path";
import { root } from "./paths.ts";
import type { Latency } from "./oha.ts";

// The benchmark results, committed with the repo so everyone (and the
// dashboard) sees the same history. Plain SQLite in rollback-journal mode, so
// the file on disk is always complete; no -wal file to forget.
export const dbPath = process.env.BM_DB ?? join(root, "results", "bench.db");

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runs (
  id            INTEGER PRIMARY KEY,
  measured_at   TEXT    NOT NULL,          -- ISO 8601, UTC
  git_sha       TEXT,                      -- the commit the services ran
  git_dirty     INTEGER NOT NULL DEFAULT 0, -- 1 if there were uncommitted changes
  seconds       INTEGER NOT NULL,          -- length of each test
  concurrency   INTEGER NOT NULL,
  cpu_n         INTEGER NOT NULL,
  machine       TEXT,                      -- "Apple M5 Pro · 18 cores · 48 GB"
  imported_from TEXT,                      -- set for runs imported from older files
  route         TEXT NOT NULL DEFAULT 'app' -- 'process': straight to each service's process; 'app': through the app port
);
CREATE TABLE IF NOT EXISTS results (
  id        INTEGER PRIMARY KEY,
  run_id    INTEGER NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  service   TEXT    NOT NULL,              -- Encore service: users-go
  lang      TEXT    NOT NULL,              -- go, bun, node, python, rust
  test      TEXT    NOT NULL,              -- ping, sort:merge, image:resize, ...
  impl      TEXT    NOT NULL,              -- what did the work: hand, Bun.Image, sharp, ...
  requests  INTEGER NOT NULL,
  rps       REAL    NOT NULL,
  failed    INTEGER NOT NULL,
  min_ms REAL, avg_ms REAL, p50_ms REAL, p75_ms REAL, p90_ms REAL, p95_ms REAL, p99_ms REAL, max_ms REAL,
  rss_mb    INTEGER                        -- service memory right after the test
);
CREATE INDEX IF NOT EXISTS results_test_lang ON results (test, lang);
`;

export function openDb(path = dbPath): DatabaseSync {
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  // Databases made before runs had a route went through the app port.
  const cols = db.prepare("PRAGMA table_info(runs)").all() as { name: string }[];
  if (!cols.some((c) => c.name === "route")) db.exec("ALTER TABLE runs ADD COLUMN route TEXT NOT NULL DEFAULT 'app'");
  return db;
}

export const machine = (): string =>
  `${cpus()[0]?.model ?? "unknown CPU"} · ${cpus().length} cores · ${Math.round(totalmem() / 2 ** 30)} GB`;

export interface RunMeta {
  measuredAt: string;
  gitSha: string | null;
  gitDirty: boolean;
  seconds: number;
  concurrency: number;
  cpuN: number;
  machine: string;
  importedFrom?: string;
  route?: "process" | "app";
}

export interface ResultRow {
  service: string;
  lang: string;
  test: string;
  impl: string;
  requests: number;
  rps: number;
  failed: number;
  latencyMs: Latency;
  rssMb: number | null;
}

// saveRun stores a run and its results in one transaction; returns its id.
export function saveRun(meta: RunMeta, rows: ResultRow[], path = dbPath): number {
  const db = openDb(path);
  try {
    db.exec("BEGIN");
    const run = db
      .prepare(
        `INSERT INTO runs (measured_at, git_sha, git_dirty, seconds, concurrency, cpu_n, machine, imported_from, route)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(meta.measuredAt, meta.gitSha, meta.gitDirty ? 1 : 0, meta.seconds, meta.concurrency, meta.cpuN, meta.machine, meta.importedFrom ?? null, meta.route ?? "app");
    const insert = db.prepare(
      `INSERT INTO results (run_id, service, lang, test, impl, requests, rps, failed,
         min_ms, avg_ms, p50_ms, p75_ms, p90_ms, p95_ms, p99_ms, max_ms, rss_mb)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    for (const r of rows) {
      const l = r.latencyMs;
      const n = (v: number) => (Number.isFinite(v) ? v : null);
      insert.run(run.lastInsertRowid, r.service, r.lang, r.test, r.impl, r.requests, r.rps, r.failed,
        n(l.min), n(l.avg), n(l.p50), n(l.p75), n(l.p90), n(l.p95), n(l.p99), n(l.max), r.rssMb);
    }
    db.exec("COMMIT");
    return Number(run.lastInsertRowid);
  } catch (err) {
    db.exec("ROLLBACK");
    throw err;
  } finally {
    db.close();
  }
}

export interface Latest {
  lang: string;
  test: string;
  impl: string;
  rps: number;
  measuredAt: string;
  seconds: number;
}

// latest returns the newest result of each (test, lang) among runs of the
// given length, so short smoke runs never stand in for real measurements.
export function latest(seconds = 30, path = dbPath): Latest[] {
  const db = openDb(path);
  try {
    return db
      .prepare(
        `SELECT r.lang, r.test, r.impl, r.rps, u.measured_at AS measuredAt, u.seconds
           FROM results r JOIN runs u ON u.id = r.run_id
          WHERE u.seconds = ?
            AND u.measured_at = (SELECT MAX(u2.measured_at) FROM results r2 JOIN runs u2 ON u2.id = r2.run_id
                                  WHERE r2.lang = r.lang AND r2.test = r.test AND u2.seconds = ?)`,
      )
      .all(seconds, seconds) as unknown as Latest[];
  } finally {
    db.close();
  }
}
