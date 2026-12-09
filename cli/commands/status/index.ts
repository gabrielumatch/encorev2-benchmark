import type { Command } from "../../lib/command.ts";
import { answers } from "../../lib/http.ts";
import { discoverServices, resolveServices, splitList } from "../../lib/services.ts";

export const status: Command = {
  id: "status",
  summary: "Show which services answer on the app port",
  effect: "read-only",
  usage: "bm status [--services <list>] [--json]",
  flags: {
    services: { type: "string", short: "s", multiple: true, description: "Services to check. Default: all" },
    json: { type: "boolean", description: "Print JSON instead of a table" },
  },
  examples: ["bm status", "bm status -s go,rust --json"],
  async run(values) {
    const svcs = resolveServices(splitList(values.services as string[]), discoverServices());
    const rows = await Promise.all(svcs.map(async (s) => ({ service: s.name, up: await answers(s) })));
    if (values.json) process.stdout.write(`${JSON.stringify(rows, null, 2)}\n`);
    else for (const r of rows) process.stdout.write(`${r.service.replace(/^users-/, "").padEnd(8)} ${r.up ? "up" : "down"}\n`);
    // Non-zero when anything is down, so scripts can wait on it.
    return rows.every((r) => r.up) ? 0 : 1;
  },
};
