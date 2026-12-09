import type { Result } from "./data";
import type { Metric } from "./catalog";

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
