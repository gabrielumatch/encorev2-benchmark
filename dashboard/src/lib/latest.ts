import type { Result } from "./data";
import type { Metric } from "./catalog";
import type { LiveState } from "./use-status";

// withLive lays the finished steps of a running load test over the stored
// results, so the leaderboard fills in as the run goes. They are replaced by
// the stored rows when the run ends and the page reloads its data.
export function withLive(latest: Map<string, Result>, live: LiveState | null | undefined, seconds: number): Map<string, Result> {
  if (!live || live.status !== "running" || live.seconds !== seconds) return latest;
  const out = new Map(latest);
  for (const s of live.steps) {
    if (s.status !== "done" || s.rps === undefined) continue;
    const key = `${s.test}\0${s.lang}`;
    const prev = latest.get(key);
    out.set(key, {
      id: -1, runId: -1, measuredAt: live.startedAt, seconds: live.seconds, gitSha: null,
      lang: s.lang, test: s.test, impl: prev?.impl ?? "", rps: s.rps, failed: s.failed ?? 0,
      min: null, avg: null, p50: s.p50 ?? null, p75: null, p90: null, p95: null, p99: s.p99 ?? null, max: null,
      rssMb: s.rssMb ?? null, live: true,
    });
  }
  return out;
}

// latestBy returns the newest result of each (test, lang) among runs of the
// given length, so a 2 s smoke run never stands in for a 30 s measurement.
export function latestBy(results: Result[], seconds: number): Map<string, Result> {
  const out = new Map<string, Result>();
  for (const r of results) {
    if (r.seconds !== seconds) continue;
    const key = `${r.test}\0${r.lang}`;
    const prev = out.get(key);
    if (!prev || prev.measuredAt <= r.measuredAt) out.set(key, r);
  }
  return out;
}

export const value = (r: Result | undefined, m: Metric): number | null => (r ? (r[m] as number | null) : null);

// score is a result's share of the best one, 0–1, whichever way is better.
export function score(v: number | null, best: number | null, higherIsBetter: boolean): number | null {
  if (v === null || best === null || v <= 0 || best <= 0) return null;
  return higherIsBetter ? v / best : best / v;
}
