import "server-only";
import { query } from "./db";

export interface Run {
  id: number;
  measuredAt: string;
  gitSha: string | null;
  gitDirty: number;
  seconds: number;
  concurrency: number;
  cpuN: number;
  machine: string | null;
  importedFrom: string | null;
}

export interface Result {
  id: number;
  runId: number;
  measuredAt: string;
  seconds: number;
  gitSha: string | null;
  lang: string;
  test: string;
  impl: string;
  rps: number;
  failed: number;
  min: number | null;
  avg: number | null;
  p50: number | null;
  p75: number | null;
  p90: number | null;
  p95: number | null;
  p99: number | null;
  max: number | null;
  rssMb: number | null;
  // A result of the load test still running, not stored yet.
  live?: boolean;
}

export function loadData(): { runs: Run[]; results: Result[] } {
  const runs = query<Run>(
    `SELECT id, measured_at AS measuredAt, git_sha AS gitSha, git_dirty AS gitDirty, seconds, concurrency,
            cpu_n AS cpuN, machine, imported_from AS importedFrom
       FROM runs ORDER BY measured_at`,
  );
  const results = query<Result>(
    `SELECT r.id, r.run_id AS runId, u.measured_at AS measuredAt, u.seconds, u.git_sha AS gitSha,
            r.lang, r.test, r.impl, r.rps, r.failed, r.min_ms AS min, r.avg_ms AS avg, r.p50_ms AS p50,
            r.p75_ms AS p75, r.p90_ms AS p90, r.p95_ms AS p95, r.p99_ms AS p99, r.max_ms AS max, r.rss_mb AS rssMb
       FROM results r JOIN runs u ON u.id = r.run_id
      ORDER BY u.measured_at, r.id`,
  );
  // node:sqlite rows have a null prototype; plain objects cross to client components.
  return { runs: runs.map((r) => ({ ...r })), results: results.map((r) => ({ ...r })) };
}
