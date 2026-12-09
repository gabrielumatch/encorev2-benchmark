import type { ParseArgsConfig } from "node:util";

export interface Flag {
  type: "string" | "boolean";
  short?: string;
  multiple?: boolean;
  default?: string | boolean;
  description: string;
}

export interface Command {
  id: string;
  summary: string;
  // read-only, local write: shown in help so the effect is clear.
  effect: "read-only" | "local write";
  usage: string;
  flags: Record<string, Flag>;
  examples: string[];
  run(values: Record<string, unknown>): Promise<number>;
}

// The flags every command takes.
export const commonFlags: Record<string, Flag> = {
  help: { type: "boolean", short: "h", description: "Show this help" },
};

export function parseConfig(cmd: Command): ParseArgsConfig["options"] {
  const options: NonNullable<ParseArgsConfig["options"]> = {};
  for (const [name, f] of Object.entries({ ...commonFlags, ...cmd.flags })) {
    // parseArgs rejects keys set to undefined, so only set the ones in use.
    const opt: NonNullable<ParseArgsConfig["options"]>[string] = { type: f.type };
    if (f.short) opt.short = f.short;
    if (f.multiple) opt.multiple = true;
    if (f.default !== undefined) opt.default = f.default as string;
    options[name] = opt;
  }
  return options;
}

export function helpText(cmd: Command): string {
  const flags = Object.entries({ ...cmd.flags, ...commonFlags }).map(([name, f]) => {
    const left = `${f.short ? `-${f.short}, ` : "    "}--${name}${f.type === "string" ? " <value>" : ""}`;
    const def = f.default !== undefined && f.default !== false ? ` (default: ${f.default})` : "";
    return `  ${left.padEnd(28)} ${f.description}${def}`;
  });
  return [
    `${cmd.summary} [${cmd.effect}]`,
    "",
    `Usage: ${cmd.usage}`,
    "",
    "Flags:",
    ...flags,
    "",
    "Examples:",
    ...cmd.examples.map((e) => `  ${e}`),
    "",
  ].join("\n");
}
