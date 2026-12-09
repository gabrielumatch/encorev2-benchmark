import type { Command } from "../../lib/command.ts";
import { checks, runChecks, type Check, type Result } from "../../lib/checks.ts";
import { bold, dim, green, info, red } from "../../lib/log.ts";
import { Spinner } from "../../lib/progress.ts";
import { interactive, select } from "../../lib/prompt.ts";

const yellow = (s: string): string => (process.stderr.isTTY && !process.env.NO_COLOR ? `\x1b[33m${s}\x1b[0m` : s);

// failing is a result that needs attention: a failed check, or one skipped
// because a check it needs failed.
const failing = (r: Result): boolean => !r.outcome.ok;

function mark(r: Result): string {
  if (r.outcome.skipped) return dim("–");
  if (r.outcome.ok) return green("✓");
  return r.check.severity === "error" ? red("✗") : yellow("⚠");
}

// report prints the checks by group, with the fix under each failed one.
function report(results: Result[]): void {
  const groups = [...new Set(results.map((r) => r.check.group))];
  for (const g of groups) {
    info(`\n${bold(g)}`);
    for (const r of results.filter((x) => x.check.group === g)) {
      const detail = r.outcome.skipped ? `skipped: needs ${r.outcome.skipped}` : r.outcome.detail;
      info(`  ${mark(r)} ${r.check.label}  ${r.outcome.ok || r.outcome.skipped ? dim(detail) : detail}`);
      if (!r.outcome.ok && !r.outcome.skipped) for (const f of r.check.fix) info(`      ${dim("$")} ${f}`);
    }
  }
}

function summary(results: Result[]): { blocking: number; warnings: number } {
  const blocking = results.filter((r) => failing(r) && r.check.severity === "error").length;
  const warnings = results.filter((r) => failing(r) && r.check.severity === "warn").length;
  return { blocking, warnings };
}

async function probeAll(list: Check[]): Promise<Result[]> {
  const spinner = new Spinner();
  let done = 0;
  spinner.set(`checking this machine (0/${list.length})`);
  try {
    return await runChecks(list, () => spinner.set(`checking this machine (${++done}/${list.length})`));
  } finally {
    spinner.stop();
  }
}

export const setup: Command = {
  id: "setup",
  summary: "Check that this machine has everything the repo needs, and fix what it can",
  effect: "local write",
  usage: "bm setup [--fix] [--json]",
  flags: {
    fix: { type: "boolean", description: "Run every available fix without asking (installs with Homebrew, npm ci, encore components)" },
    json: { type: "boolean", description: "Print the checks as JSON on stdout: [{ id, ok, severity, detail }]" },
  },
  examples: ["bm setup", "bm setup --fix", "bm setup --json | jq '.[] | select(.ok | not)'"],
  menu: { label: "Check this machine (setup)" },
  async run(values) {
    const json = Boolean(values.json);
    let results = await probeAll(checks);

    // Fixes: offered on a terminal, run with --fix, only listed otherwise.
    const fixable = results.filter((r) => failing(r) && !r.outcome.skipped && r.check.repair);
    let fix = Boolean(values.fix);
    if (!json) report(results);
    if (fixable.length && !fix && !json && interactive()) {
      info(`\n${bold("Fixes bm can run")}`);
      for (const r of fixable) info(`  ${dim("$")} ${r.check.repair!.label}`);
      fix = await select("Run them now?", [
        { label: "Yes, run them", value: true },
        { label: "No", value: false },
      ]);
    }
    if (fix && fixable.length) {
      for (const r of fixable) {
        info(`\n${dim("▸")} ${r.check.repair!.label}`);
        try {
          await r.check.repair!.run();
        } catch (err) {
          info(`  ${red("✗")} ${(err as Error).message}`);
        }
      }
      // Probe again: the summary is the state after fixing.
      results = await probeAll(checks);
      if (!json) {
        info(`\n${bold("After the fixes")}`);
        report(results);
      }
    }

    const { blocking, warnings } = summary(results);
    if (json) {
      process.stdout.write(
        `${JSON.stringify(
          results.map((r) => ({ id: r.check.id, ok: r.outcome.ok, severity: r.check.severity, detail: r.outcome.skipped ? `skipped: needs ${r.outcome.skipped}` : r.outcome.detail })),
          null,
          2,
        )}\n`,
      );
    } else {
      const parts = [blocking ? red(`${blocking} blocking`) : green("nothing blocking"), warnings ? yellow(`${warnings} optional`) : ""].filter(Boolean);
      info(`\n${parts.join(", ")}${blocking ? `. Fix the ✗ above${fixable.length && !fix ? ", or run `bm setup --fix`" : ""}.` : ". Next: bm up"}`);
    }
    return blocking ? 1 : 0;
  },
};
