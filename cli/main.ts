// bm: runs and benchmarks the users-* services. See `bm --help`.
//
// The entry point owns the process: it looks the command up in the registry,
// parses its flags, runs it, and turns the outcome into the exit code:
// 0 success, 1 failure, 2 usage error, 130 cancelled with Ctrl-C.
import { parseArgs } from "node:util";
import { commands } from "./commands/registry.ts";
import { helpText, parseConfig, toArgv, type Command } from "./lib/command.ts";
import { CliError, UsageError } from "./lib/errors.ts";
import { homedir } from "node:os";
import { accent, bold, dim, error, info, step, visibleLength } from "./lib/log.ts";
import { root, stateDir } from "./lib/paths.ts";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { discoverServices } from "./lib/services.ts";
import { loadTests } from "./lib/tests.ts";
import { Back, Cancelled, eraseLines, interactive, releaseInput, select } from "./lib/prompt.ts";
import { allUp, appState, statusLine } from "./lib/state.ts";
import { up } from "./commands/up/index.ts";
import { children } from "./lib/spawn.ts";

function mainHelp(): string {
  const width = Math.max(...commands.map((c) => c.id.length));
  return [
    "bm: run and benchmark the same service in every language",
    "",
    "Usage: bm <command> [flags]",
    "",
    "Commands:",
    ...commands.map((c) => `  ${c.id.padEnd(width)}  ${c.summary}`),
    "",
    "Run `bm <command> --help` (or `bm help <command>`) for a command's flags and examples.",
    "",
  ].join("\n");
}

const find = (id: string): Command | undefined => commands.find((c) => c.id === id.toLowerCase());

export async function main(argv: string[]): Promise<number> {
  const [first, ...rest] = argv;
  // No command on a terminal: the menu. Without one (pipes, CI, agents): the
  // help, and exit 2, so nothing waits for input.
  if (first === undefined && interactive()) {
    try {
      return await menu();
    } finally {
      releaseInput();
    }
  }
  if (first === undefined || first === "--help" || first === "-h") {
    process.stdout.write(mainHelp());
    return first === undefined ? 2 : 0;
  }
  if (first === "help") {
    const cmd = rest[0] ? find(rest[0]) : undefined;
    if (rest[0] && !cmd) throw new UsageError(`unknown command "${rest[0]}"`);
    process.stdout.write(cmd ? helpText(cmd) : mainHelp());
    return 0;
  }
  const cmd = find(first);
  if (!cmd) throw new UsageError(`unknown command "${first}". Commands: ${commands.map((c) => c.id).join(", ")}`);

  let values: Record<string, unknown>;
  try {
    ({ values } = parseArgs({ args: rest, options: parseConfig(cmd), strict: true, allowPositionals: false }));
  } catch (err) {
    throw new UsageError(`${(err as Error).message}\n\nUsage: ${cmd.usage}`);
  }
  if (values.help) {
    process.stdout.write(helpText(cmd));
    return 0;
  }
  try {
    return await cmd.run(values);
  } catch (err) {
    if (err instanceof UsageError) err.message += `\n\nUsage: ${cmd.usage}`;
    throw err;
  }
}

// banner is the box at the top of the menu, in the style of Claude Code's.
function banner(): string {
  const svcs = discoverServices();
  const lines = [
    `${accent("✻")} ${bold("bm")}  ${dim("encorev2 benchmark")}`,
    "",
    dim(`${svcs.length} services · ${loadTests.length} benchmarks · ${root.replace(homedir(), "~")}`),
  ];
  const w = Math.max(...lines.map(visibleLength)) + 2;
  const row = (l: string) => `${dim("│")} ${l}${" ".repeat(w - visibleLength(l) - 1)}${dim("│")}`;
  return `\n${dim(`╭${"─".repeat(w)}╮`)}\n${lines.map(row).join("\n")}\n${dim(`╰${"─".repeat(w)}╯`)}\n\n`;
}

// menu shows the commands that make sense in the app's current state, with
// that state as a footer. It runs the pick, asking for its options, and comes
// back until the user quits. A failed command is reported and the menu stays.
async function menu(): Promise<number> {
  const quit = Symbol("quit");
  process.stderr.write(banner());
  for (;;) {
    const state = await appState();
    const entries = commands.filter((c) => c.menu && (c.menu.show?.(state) ?? true));
    let cmd: Command | typeof quit;
    try {
      cmd = await select(
        undefined,
        [...entries.map((c) => ({ label: c.menu!.label, value: c as Command | typeof quit })), { label: "Quit", value: quit }],
        { footer: statusLine(state), back: false },
      );
    } catch (err) {
      if (err instanceof Cancelled) return 0;
      throw err;
    }
    if (cmd === quit) return 0;
    try {
      const { values } = parseArgs({ args: [], options: parseConfig(cmd), strict: true });
      await cmd.prompt?.(values);
      if (cmd.menu?.needsApp && !allUp(state)) {
        step("the app is not fully up; starting it first");
        await up.run({ services: [], timeout: "300" });
      }
      step(`bm ${toArgv(cmd, values).join(" ")}`);
      await cmd.run(values);
    } catch (err) {
      // Back from the first question: erase the menu's answer and show it again.
      if (err instanceof Back) {
        eraseLines(1);
        continue;
      }
      if (err instanceof Cancelled) continue;
      if (!(err instanceof CliError || err instanceof UsageError)) throw err;
      error(err.message);
    }
    process.stderr.write("\n");
  }
}

// Ctrl-C or kill: stop the children (ab, scripts), release the load lock,
// and exit 130 (143 for SIGTERM).
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
  process.on(signal, () => {
    for (const child of children) child.kill("SIGINT");
    rmSync(join(stateDir, "load.lock"), { force: true });
    process.stderr.write("\r\x1b[2K\x1b[?25h");
    info("cancelled");
    process.exit(code);
  });
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof Cancelled) {
    info("cancelled");
    process.exitCode = 130;
  } else if (err instanceof UsageError) {
    error(err.message);
    process.exitCode = 2;
  } else if (err instanceof CliError) {
    error(err.message);
    process.exitCode = 1;
  } else {
    error(process.env.DEBUG ? String((err as Error).stack) : `${(err as Error).message} (set DEBUG=1 for the stack trace)`);
    process.exitCode = 1;
  }
}
