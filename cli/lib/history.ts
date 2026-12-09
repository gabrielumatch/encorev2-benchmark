import type { Latest } from "./db.ts";

export { latest } from "./db.ts";

// summary is one line per test: the latest req/s of each language, fastest first.
export function summary(test: string, all: Latest[]): string {
  const rows = all.filter((m) => m.test === test).sort((a, b) => b.rps - a.rps);
  if (rows.length === 0) return "never run";
  const date = rows.map((r) => r.measuredAt).sort().at(-1)!.slice(0, 10);
  return `${rows.map((r) => `${r.lang} ${Math.round(r.rps).toLocaleString("en-US")}`).join(" · ")} req/s (${date})`;
}

// short is the best result and the date of the latest run, for menus.
export function short(test: string, all: Latest[]): string {
  const rows = all.filter((m) => m.test === test).sort((a, b) => b.rps - a.rps);
  if (rows.length === 0) return "no 30 s run yet";
  const best = rows[0]!;
  const date = rows.map((r) => r.measuredAt).sort().at(-1)!.slice(5, 10);
  return `best ${best.lang} ${Math.round(best.rps).toLocaleString("en-US")} req/s · last run ${date}`;
}
