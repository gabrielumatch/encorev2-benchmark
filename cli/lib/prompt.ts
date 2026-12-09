import { emitKeypressEvents } from "node:readline";
import { accent, bold, dim, visibleLength } from "./log.ts";

// Prompts for the interactive mode, drawn on stderr. They only run on a TTY;
// main.ts never calls them otherwise, so scripts and agents can't block here.

export class Cancelled extends Error {
  override name = "Cancelled";
}

export interface Choice<T> {
  label: string;
  hint?: string;
  value: T;
}

export interface Key {
  name?: string;
  ctrl?: boolean;
  sequence?: string;
}

export const interactive = (): boolean =>
  Boolean(process.stdin.isTTY && process.stderr.isTTY && !process.env.CI);

// The state of a list prompt and how each key changes it. Pure, so it can be
// tested without a terminal.
export interface ListState {
  cursor: number;
  selected: boolean[];
  multi: boolean;
  done: boolean;
}

export function listKey(s: ListState, key: Key): ListState {
  const n = s.selected.length;
  if (key.ctrl && key.name === "c") throw new Cancelled();
  if (key.name === "escape" || key.name === "q") throw new Cancelled();
  switch (key.name) {
    case "up":
    case "k":
      return { ...s, cursor: (s.cursor - 1 + n) % n };
    case "down":
    case "j":
      return { ...s, cursor: (s.cursor + 1) % n };
    case "space": {
      if (!s.multi) return s;
      const selected = [...s.selected];
      selected[s.cursor] = !selected[s.cursor];
      return { ...s, selected };
    }
    case "a": {
      if (!s.multi) return s;
      const all = s.selected.every(Boolean);
      return { ...s, selected: s.selected.map(() => !all) };
    }
    case "return":
      // A multi-select needs at least one item.
      if (s.multi && !s.selected.some(Boolean)) return s;
      return { ...s, done: true };
    default:
      return s;
  }
}

// readKeys feeds keypresses to onKey until it returns true, with the terminal
// in raw mode, and always restores it.
function readKeys(onKey: (key: Key) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    process.stderr.write("\x1b[?25l"); // hide the cursor
    const cleanup = () => {
      stdin.off("keypress", handler);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\x1b[?25h");
    };
    const handler = (_: string, key: Key) => {
      try {
        if (onKey(key ?? {})) {
          cleanup();
          resolve();
        }
      } catch (err) {
        cleanup();
        reject(err);
      }
    };
    stdin.on("keypress", handler);
  });
}

// Redraws a block of lines in place.
function painter() {
  let lines = 0;
  return (text: string) => {
    if (lines > 0) process.stderr.write(`\x1b[${lines}A\x1b[0J`);
    process.stderr.write(`${text}\n`);
    lines = text.split("\n").length;
  };
}

export interface ListOptions {
  // A status line under the options, as in Claude Code's footer.
  footer?: string;
}

async function list<T>(message: string | undefined, choices: Choice<T>[], multi: boolean, initial: boolean[], opts: ListOptions = {}): Promise<T[]> {
  let s: ListState = { cursor: 0, selected: initial, multi, done: false };
  const paint = painter();
  const keys = multi
    ? "↑/↓ to move · space to toggle · a for all · enter to confirm · esc to cancel"
    : "↑/↓ or 1–9 to choose · enter to select · esc to cancel";
  const width = Math.max(...choices.map((c) => c.label.length));
  const draw = () => {
    const rows = choices.map((c, i) => {
      const on = i === s.cursor;
      const num = `${i + 1}.`.padEnd(3);
      const box = multi ? (s.selected[i] ? `${accent("◉")} ` : `${dim("◯")} `) : "";
      const label = c.label.padEnd(width);
      const left = on ? accent(`❯ ${num}`) + box + accent(bold(label)) : `  ${dim(num)}${box}${label}`;
      return ` ${left}   ${dim(c.hint ?? "")}`;
    });
    const cols = process.stderr.columns ?? 100;
    const footer = opts.footer ?? "";
    const gap = Math.max(2, cols - 2 - visibleLength(footer) - keys.length);
    const bottom = cols - 2 >= visibleLength(footer) + keys.length + 2 ? ` ${footer}${" ".repeat(gap)}${dim(keys)}` : ` ${footer}\n ${dim(keys)}`;
    paint([...(message ? [` ${bold(message)}`, ""] : []), ...rows, "", bottom].join("\n"));
  };
  draw();
  await readKeys((key) => {
    const digit = Number(key.sequence);
    if (Number.isInteger(digit) && digit >= 1 && digit <= choices.length) {
      if (multi) s = listKey({ ...s, cursor: digit - 1 }, { name: "space" });
      else s = { ...s, cursor: digit - 1, done: true };
    } else {
      s = listKey(s, key);
    }
    if (!s.done) draw();
    return s.done;
  });
  const picked = multi ? choices.filter((_, i) => s.selected[i]) : [choices[s.cursor]!];
  paint(` ${accent("⏺")} ${message ? `${message} ` : ""}${bold(picked.map((c) => c.label.trim()).join(", "))}`);
  return picked.map((c) => c.value);
}

export const select = <T>(message: string | undefined, choices: Choice<T>[], opts?: ListOptions): Promise<T> =>
  list(message, choices, false, choices.map(() => false), opts).then((v) => v[0]!);

export const multiselect = <T>(message: string, choices: Choice<T>[], initial = true): Promise<T[]> =>
  list(message, choices, true, choices.map(() => initial));

// input reads a line; enter alone keeps the default. validate returns an
// error message, or undefined when the value is fine.
export async function input(message: string, def: string, validate: (v: string) => string | undefined): Promise<string> {
  const paint = painter();
  let value = "";
  let problem: string | undefined;
  const draw = () =>
    paint(` ${bold(message)} ${dim(`(enter for ${def})`)}\n ${accent("❯")} ${value}${problem ? `\n   ${problem}` : ""}`);
  draw();
  await readKeys((key) => {
    if (key.ctrl && key.name === "c") throw new Cancelled();
    if (key.name === "escape") throw new Cancelled();
    if (key.name === "return") {
      problem = validate(value || def);
      if (!problem) return true;
    } else if (key.name === "backspace") {
      value = value.slice(0, -1);
      problem = undefined;
    } else if (key.sequence && key.sequence.length === 1 && !key.ctrl && key.sequence >= " ") {
      value += key.sequence;
      problem = undefined;
    }
    draw();
    return false;
  });
  value ||= def;
  paint(` ${accent("⏺")} ${message} ${bold(value)}`);
  return value;
}
