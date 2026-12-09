import type { ParseArgsConfig } from "node:util";
import type { AppState } from "./state.ts";

export interface Flag {
  type: "string" | "boolean";
  short?: string;
  multiple?: boolean;
  default?: string | boolean;
  description: string;
}

export interface MenuEntry {
  label: string;
  // Whether to offer it in this state, e.g. "start" only while the app is down.
  show?: (state: AppState) => boolean;
  // Start the app first when it is not fully up.
  needsApp?: boolean;
}

export interface Command {
  id: string;
  summary: string;
  // read-only, local write: shown in help so the effect is clear.
  effect: "read-only" | "local write";
  usage: string;
  flags: Record<string, Flag>;
  examples: string[];
  // How the command appears in the interactive menu; without this it is not
  // in the menu (it still works from flags).
  menu?: MenuEntry;
  // Interactive mode only: asks for the options, filling the same values the
  // flags would, so run can't tell which mode it was called from.
  prompt?(values: Record<string, unknown>): Promise<void>;
  run(values: Record<string, unknown>): Promise<number>;
}

// toArgv turns values back into the flags that give them, so the menu can
// show the command to type next time.
export function toArgv(cmd: Command, values: Record<string, unknown>): string[] {
  const argv = [cmd.id];
  for (const [name, f] of Object.entries(cmd.flags)) {
    const v = values[name];
    if (v === undefined || v === false) continue;
    if (v === true) argv.push(`--${name}`);
    else if (Array.isArray(v)) {
      if (v.length > 0) argv.push(`--${name}`, v.join(","));
    } else if (String(v) !== String(f.default)) argv.push(`--${name}`, String(v));
  }
  return argv;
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
