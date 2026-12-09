import { join } from "node:path";
import type { Command } from "../../lib/command.ts";
import { CliError } from "../../lib/errors.ts";
import { answers } from "../../lib/http.ts";
import { step } from "../../lib/log.ts";
import { root } from "../../lib/paths.ts";
import { multiselect, steps } from "../../lib/prompt.ts";
import { discoverServices, referenceId, resolveServices, splitList, type Service } from "../../lib/services.ts";
import { run } from "../../lib/spawn.ts";

// The request suites: each script prints one normalized line per request.
const suites = [
  { id: "crud", script: join(root, "bench", "parity.sh") },
  { id: "bench", script: join(root, "bench", "parity-bench.sh") },
];

// firstDifference returns the first line where two outputs differ.
export function firstDifference(a: string, b: string): { line: number; want: string; got: string } | undefined {
  const x = a.split("\n");
  const y = b.split("\n");
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) return { line: i + 1, want: x[i] ?? "(missing)", got: y[i] ?? "(missing)" };
  }
  return undefined;
}

export const parity: Command = {
  id: "parity",
  summary: `Check that every language returns the same statuses and bodies as ${referenceId}`,
  effect: "read-only",
  usage: "bm parity [--services <list>] [--json]",
  flags: {
    services: { type: "string", short: "s", multiple: true, description: `Languages to compare with ${referenceId}. Default: all` },
    json: { type: "boolean", description: "Print JSON instead of text" },
  },
  examples: ["bm parity", "bm parity -s node --json"],
  menu: { label: "Verify all languages answer the same", needsApp: true },
  async prompt(values) {
    const all = discoverServices().filter((s) => s.id !== referenceId);
    await steps([
      async () => {
        const picked = await multiselect("Languages to compare with go", all.map((s) => ({ label: s.id, hint: s.runtime ? `${s.lang} (${s.runtime})` : s.lang, value: s.id })));
        values.services = picked.length === all.length ? [] : [picked.join(",")];
      },
    ]);
  },
  async run(values) {
    const all = discoverServices();
    const ref = all.find((s) => s.id === referenceId)!;
    const svcs = resolveServices(splitList(values.services as string[]), all).filter((s) => s !== ref);
    for (const s of [ref, ...svcs]) {
      if (!(await answers(s))) throw new CliError(`${s.id} is not answering. Start the app with \`bm up\` first.`);
    }

    const output = async (svc: Service, script: string): Promise<string> =>
      (await run("bash", [script, svc.name])).stdout;
    const results = [];
    for (const suite of suites) {
      step(`${suite.id}: ${ref.id} (reference)`);
      const want = await output(ref, suite.script);
      for (const svc of svcs) {
        step(`${suite.id}: ${svc.id}`);
        const diff = firstDifference(want, await output(svc, suite.script));
        results.push({ suite: suite.id, service: svc.name, identical: !diff, difference: diff ?? null });
      }
    }

    const ok = results.every((r) => r.identical);
    if (values.json) {
      process.stdout.write(`${JSON.stringify({ ok, reference: ref.name, results }, null, 2)}\n`);
    } else {
      for (const r of results) {
        process.stdout.write(`${r.suite.padEnd(6)} ${r.service.replace(/^users-/, "").padEnd(8)} ${r.identical ? "identical" : "DIFFERS"}\n`);
        if (r.difference) {
          process.stdout.write(`  line ${r.difference.line}\n  ${ref.id}: ${r.difference.want}\n  ${r.service.replace(/^users-/, "")}: ${r.difference.got}\n`);
        }
      }
    }
    return ok ? 0 : 1;
  },
};
