import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "./paths.ts";
import type { Latency } from "./ab.ts";

// Every `bm load` run is saved here, one JSON file per run.
export const resultsDir = join(stateDir, "results");

export interface Measurement {
  service: string;
  test: string;
  rps: number;
  failed: number;
  latencyMs: Latency;
  measuredAt: string;
  seconds: number;
}

interface RunDoc {
  measuredAt: string;
  config: { seconds: number };
  results: { service: string; test: string; rps: number; failed: number; latencyMs: Latency }[];
}

export function saveRun(doc: RunDoc): string {
  mkdirSync(resultsDir, { recursive: true });
  const file = join(resultsDir, `${doc.measuredAt.replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, `${JSON.stringify(doc, null, 2)}\n`);
  return file;
}

// latest returns the newest measurement of each (test, service).
export function latest(dir = resultsDir): Measurement[] {
  if (!existsSync(dir)) return [];
  const byKey = new Map<string, Measurement>();
  const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();
  for (const f of files) {
    let doc: RunDoc;
    try {
      doc = JSON.parse(readFileSync(join(dir, f), "utf8"));
    } catch {
      continue; // a half-written or foreign file
    }
    for (const r of doc.results ?? []) {
      byKey.set(`${r.test}\0${r.service}`, { ...r, measuredAt: doc.measuredAt, seconds: doc.config?.seconds });
    }
  }
  return [...byKey.values()];
}

// summary is one line per test: the latest req/s of each service, fastest first.
export function summary(test: string, all: Measurement[]): string {
  const rows = all.filter((m) => m.test === test).sort((a, b) => b.rps - a.rps);
  if (rows.length === 0) return "never run";
  const date = rows.map((r) => r.measuredAt).sort().at(-1)!.slice(0, 10);
  return `${rows.map((r) => `${r.service.replace(/^users-/, "")} ${Math.round(r.rps).toLocaleString("en-US")}`).join(" · ")} req/s (${date})`;
}

// short is the best result and the date of the latest run, for menus.
export function short(test: string, all: Measurement[]): string {
  const rows = all.filter((m) => m.test === test).sort((a, b) => b.rps - a.rps);
  if (rows.length === 0) return "never run";
  const best = rows[0]!;
  const date = rows.map((r) => r.measuredAt).sort().at(-1)!.slice(5, 10);
  return `best ${best.service.replace(/^users-/, "")} ${Math.round(best.rps).toLocaleString("en-US")} req/s · last run ${date}`;
}
