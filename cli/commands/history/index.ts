import type { Command } from "../../lib/command.ts";
import { dbPath } from "../../lib/db.ts";
import { latest } from "../../lib/history.ts";
import { dim, info } from "../../lib/log.ts";
import { rpsCell, table } from "../../lib/table.ts";
import { discoverServices } from "../../lib/services.ts";
import { loadTests } from "../../lib/tests.ts";

export const history: Command = {
  id: "history",
  summary: "Show the latest saved result of each benchmark",
  effect: "read-only",
  usage: "bm history [--json]",
  flags: {
    json: { type: "boolean", description: "Print every latest measurement as JSON" },
    seconds: { type: "string", default: "30", description: "Only runs of this length" },
  },
  examples: ["bm history", "bm history --json | jq '.[] | select(.test==\"cpu\")'"],
  menu: { label: "Show latest results" },
  async run(values) {
    const all = latest(Number(values.seconds));
    if (values.json) {
      process.stdout.write(`${JSON.stringify(all, null, 2)}\n`);
      return 0;
    }
    if (all.length === 0) info(`no ${values.seconds} s runs in ${dbPath} yet; run \`bm load\``);
    // Columns: services, fastest overall first (by their share of the best in each test).
    const svcs = discoverServices().map((s) => s.id);
    const score = (svc: string) =>
      loadTests.reduce((sum, t) => {
        const rows = all.filter((m) => m.test === t.id);
        const best = Math.max(...rows.map((m) => m.rps));
        const mine = rows.find((m) => m.lang === svc)?.rps ?? 0;
        return sum + (best > 0 ? mine / best : 0);
      }, 0);
    svcs.sort((a, b) => score(b) - score(a));
    const rows = loadTests.map((t) => {
      const ms = all.filter((m) => m.test === t.id);
      const best = Math.max(...ms.map((m) => m.rps));
      const when = ms.map((m) => m.measuredAt).sort().at(-1);
      return [t.id, ...svcs.map((s) => rpsCell(ms.find((m) => m.lang === s)?.rps, best)), dim(when ? when.slice(5, 10) : "never")];
    });
    const out = table(["req/s", ...svcs, "run"], rows);
    // Colors only on a terminal: piped, the table is plain text.
    process.stdout.write(`\n${process.stdout.isTTY ? out : out.replace(/\x1b\[[0-9;]*m/g, "")}\n`);
    return 0;
  },
};
