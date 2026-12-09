import { bold, dim, green } from "./log.ts";

// visible length, ignoring ANSI color codes.
const width = (s: string): number => s.replace(/\x1b\[[0-9;]*m/g, "").length;
const padEnd = (s: string, n: number): string => s + " ".repeat(Math.max(0, n - width(s)));
const padStart = (s: string, n: number): string => " ".repeat(Math.max(0, n - width(s))) + s;

// table draws rows with box-drawing rules: the first column left-aligned,
// the others right-aligned.
export function table(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(width(h), ...rows.map((r) => width(r[i] ?? ""))));
  const cell = (s: string, i: number) => (i === 0 ? padEnd(s, widths[i]!) : padStart(s, widths[i]!));
  const line = (r: string[]) => `  ${r.map(cell).join("   ")}`;
  const rule = dim(`  ${widths.map((w) => "─".repeat(w)).join("───")}`);
  return [line(header.map((h) => bold(h))), rule, ...rows.map(line)].join("\n") + "\n";
}

const fmt = (n: number): string => Math.round(n).toLocaleString("en-US");

// rpsCell is a service's req/s with its share of the best: the best in green.
export function rpsCell(rps: number | undefined, best: number): string {
  if (rps === undefined) return dim("—");
  if (rps === best) return green(bold(fmt(rps)));
  return `${fmt(rps)} ${dim(`${String(Math.round((rps / best) * 100)).padStart(3)}%`)}`;
}
