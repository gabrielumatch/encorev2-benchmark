// Rewrites the "Results at a glance" table in the README from
// results/bench.db: the newest 30 s result of each test in each language,
// as the dashboard's leaderboard shows it. The Pages workflow runs it on
// every push to main and commits the change; run it by hand with
//   node dashboard/scripts/readme.mjs
//   (add --disable-warning=MODULE_TYPELESS_PACKAGE_JSON to silence Node's
//   note about loading catalog.ts as an ES module)
// Only the text between the results markers is replaced.
import { readFileSync, writeFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { TESTS } from "../src/lib/catalog.ts";

const root = fileURLToPath(new URL("../../", import.meta.url));
const readmePath = `${root}README.md`;
const SECONDS = 30;
// README column order: fastest language first, as the text discusses them.
const COLUMNS = [
  ["rust", "Rust"],
  ["go", "Go"],
  ["bun", "Bun"],
  ["node", "Node"],
  ["python", "Python"],
];
// Implementations not worth a label: the benchmark's own code, Postgres in
// every CRUD test, and each language's standard sort and hash set.
const UNLABELED = new Set(["hand", "Postgres", "stdlib sort", "stdlib hash set"]);
const START = "<!-- results:start -->";
const END = "<!-- results:end -->";

const db = new DatabaseSync(`${root}results/bench.db`, { readOnly: true });
const rows = db
  .prepare(
    `SELECT u.id AS run, u.measured_at AS at, u.machine, u.concurrency, u.route, r.lang, r.test, r.impl, r.rps
       FROM results r JOIN runs u ON u.id = r.run_id
      WHERE u.seconds = ?
      ORDER BY u.measured_at, r.id`,
  )
  .all(SECONDS);
db.close();

// The newest row wins for each (test, lang), as in the dashboard's latestBy.
const latest = new Map();
for (const r of rows) latest.set(`${r.test}\0${r.lang}`, r);
const used = [...latest.values()];
if (used.length === 0) throw new Error(`no ${SECONDS} s results in results/bench.db`);

const runs = [...new Set(used.map((r) => r.run))].sort((a, b) => a - b);
const newest = used.reduce((a, b) => (a.at >= b.at ? a : b));
const sdk = JSON.parse(readFileSync(`${root}languages/bun/package.json`, "utf8")).dependencies["@encore.dev/sdk"];
const fmt = (n) => Math.round(n).toLocaleString("en-US");
const runList = runs.length === 1 ? `run ${runs[0]}` : `runs ${runs.slice(0, -1).join(", ")} and ${runs.at(-1)}`;
const route =
  newest.route === "app"
    ? "through the app port"
    : "straight to each service's process";

const lines = [
  START,
  `Requests per second: the newest ${SECONDS} s result of each test in each language`,
  `(${runList}), on ${(newest.machine ?? "one machine").replaceAll(" · ", ", ")},`,
  `under \`encore run\` with Encore ${sdk}, sent ${route}`,
  `with ${newest.concurrency} keep-alive connections. Higher is better; the best of each row is`,
  "in bold. This table is generated from `results/bench.db` on every push to `main`.",
  "",
  `| req/s | ${COLUMNS.map(([, label]) => label).join(" | ")} |`,
  `|---|${COLUMNS.map(() => "---:").join("|")}|`,
];
for (const test of TESTS) {
  const cells = COLUMNS.map(([lang]) => latest.get(`${test}\0${lang}`));
  if (cells.every((c) => !c)) continue;
  const best = Math.max(...cells.map((c) => (c ? Math.round(c.rps) : 0)));
  const shown = cells.map((c) => {
    if (!c) return "—";
    const v = Math.round(c.rps) === best ? `**${fmt(c.rps)}**` : fmt(c.rps);
    return UNLABELED.has(c.impl) ? v : `${v} <sub>${c.impl}</sub>`;
  });
  lines.push(`| \`${test}\` | ${shown.join(" | ")} |`);
}
lines.push(END);

const readme = readFileSync(readmePath, "utf8");
const from = readme.indexOf(START);
const to = readme.indexOf(END);
if (from < 0 || to < from) throw new Error(`README.md needs the ${START} and ${END} markers`);
const next = readme.slice(0, from) + lines.join("\n") + readme.slice(to + END.length);
if (next !== readme) writeFileSync(readmePath, next);
console.error(next === readme ? "README.md already up to date" : `README.md updated from ${runList}`);
