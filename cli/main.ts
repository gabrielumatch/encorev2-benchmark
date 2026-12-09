// bm: runs and benchmarks the users-* services. See `./bm --help`.
//
// The entry point owns the process: it looks the command up in the registry,
// parses its flags, runs it, and turns the outcome into the exit code:
// 0 success, 1 failure, 2 usage error, 130 cancelled with Ctrl-C.
import { parseArgs } from "node:util";
import { commands } from "./commands/registry.ts";
import { helpText, parseConfig, type Command } from "./lib/command.ts";
import { CliError, UsageError } from "./lib/errors.ts";
import { error, info } from "./lib/log.ts";
import { children } from "./lib/spawn.ts";

function mainHelp(): string {
  const width = Math.max(...commands.map((c) => c.id.length));
  return [
    "bm: run and benchmark the users-* services",
    "",
    "Usage: ./bm <command> [flags]",
    "",
    "Commands:",
    ...commands.map((c) => `  ${c.id.padEnd(width)}  ${c.summary}`),
    "",
    "Run `./bm <command> --help` (or `./bm help <command>`) for a command's flags and examples.",
    "",
  ].join("\n");
}

const find = (id: string): Command | undefined => commands.find((c) => c.id === id.toLowerCase());

export async function main(argv: string[]): Promise<number> {
  const [first, ...rest] = argv;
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

// Ctrl-C: stop the children (ab, scripts) and exit 130.
process.on("SIGINT", () => {
  for (const child of children) child.kill("SIGINT");
  process.stderr.write("\r\x1b[2K");
  info("cancelled");
  process.exit(130);
});

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (err) {
  if (err instanceof UsageError) {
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
