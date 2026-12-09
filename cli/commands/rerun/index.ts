import type { Command } from "../../lib/command.ts";
import { UsageError } from "../../lib/errors.ts";
import { latest, short } from "../../lib/history.ts";
import { duration, multiselect, select, steps } from "../../lib/prompt.ts";
import { discoverServices } from "../../lib/services.ts";
import { loadTests } from "../../lib/tests.ts";
import { load, secondsProblem } from "../load/index.ts";

// rerun is `load` for one benchmark, picked from a list that shows its latest
// results. From flags it is `bm load -t <test>`.
export const rerun: Command = {
  id: "rerun",
  summary: "Run one benchmark again",
  effect: "read-only",
  usage: "bm rerun --test <test> [--services <list>] [--seconds <n>]",
  flags: {
    test: { type: "string", short: "t", description: `The benchmark (${loadTests.map((t) => t.id).join(", ")})` },
    services: { type: "string", short: "s", multiple: true, description: "Services to run it on. Default: all" },
    seconds: { type: "string", default: "30", description: "Length of each run" },
  },
  examples: ["bm rerun --test sort:merge", "bm rerun -t cpu -s rust,go --seconds 10"],
  menu: { label: "Run one benchmark again", needsApp: true },
  async prompt(values) {
    const all = latest();
    const width = Math.max(...loadTests.map((t) => t.id.length));
    const svcs = discoverServices();
    // Answers so far, so going back shows them again.
    let svcPick: string[] | undefined;
    await steps([
      async () => {
        values.test = await select(
          "Which benchmark?",
          loadTests.map((t) => ({ label: t.id.padEnd(width), hint: short(t.id, all), value: t.id })),
        );
      },
      async () => {
        const picked = (svcPick = await multiselect("Services", svcs.map((s) => ({ label: s.id, hint: s.runtime ? `${s.lang} (${s.runtime})` : s.lang, value: s.id })), svcPick ?? true));
        values.services = picked.length === svcs.length ? [] : [picked.join(",")];
      },
      async () => {
        values.seconds = await duration("Seconds per run", 30, secondsProblem);
      },
    ]);
  },
  async run(values) {
    if (!values.test) throw new UsageError("--test is required");
    return load.run({ ...values, tests: [String(values.test)], concurrency: "10", "cpu-n": "10000" });
  },
};
