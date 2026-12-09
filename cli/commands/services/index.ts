import type { Command } from "../../lib/command.ts";
import { discoverServices } from "../../lib/services.ts";
import { root } from "../../lib/paths.ts";
import { relative } from "node:path";

export const services: Command = {
  id: "services",
  summary: "List the services found in languages/",
  effect: "read-only",
  usage: "bm services [--json]",
  flags: { json: { type: "boolean", description: "Print JSON instead of a table" } },
  examples: ["bm services", "bm services --json | jq -r '.[].name'"],
  menu: { label: "List services" },
  async run(values) {
    const all = discoverServices().map((s) => ({ ...s, dir: relative(root, s.dir) }));
    if (values.json) {
      process.stdout.write(`${JSON.stringify(all, null, 2)}\n`);
      return 0;
    }
    for (const s of all) {
      const lang = s.runtime ? `${s.lang} (${s.runtime})` : s.lang;
      process.stdout.write(`${s.id.padEnd(8)} ${s.name.padEnd(14)} ${lang.padEnd(18)} ${s.dir}\n`);
    }
    return 0;
  },
};
