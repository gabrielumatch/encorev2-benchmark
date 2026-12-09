import { appendFileSync } from "node:fs";
import { emitKeypressEvents } from "node:readline";
import { accent, bold, dim, visibleLength } from "./log.ts";

// Prompts for the interactive mode, drawn on stderr. They only run on a TTY;
// main.ts never calls them otherwise, so scripts and agents can't block here.

export class Cancelled extends Error {
  override name = "Cancelled";
}

// Back: the user pressed backspace to return to the previous question.
export class Back extends Error {
  override name = "Back";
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
  // Whether backspace goes back; off for the main menu.
  back?: boolean;
}

export function listKey(s: ListState, key: Key): ListState {
  const n = s.selected.length;
  if (key.ctrl && key.name === "c") throw new Cancelled();
  if (key.name === "escape" || key.name === "q") throw new Cancelled();
  if (key.name === "backspace" && s.back) throw new Back();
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
    case "enter":
      // Nothing selected: enter picks the item under the cursor.
      if (s.multi && !s.selected.some(Boolean)) {
        return { ...s, selected: s.selected.map((_, i) => i === s.cursor), done: true };
      }
      return { ...s, done: true };
    default:
      return s;
  }
}

// One keypress reader for the whole session. Prompts take turns as its
// listener; stdin is never paused between them, so no keypress is lost when
// one prompt ends and the next begins. releaseInput() lets the process exit.
let reader: ((key: Key) => void) | undefined;
let readerReady = false;

function ensureReader(): void {
  if (readerReady) return;
  readerReady = true;
  emitKeypressEvents(process.stdin);
  process.stdin.on("keypress", (sequence: string, key: Key | undefined) => {
    const k = key ?? { sequence };
    if (process.env.BM_DEBUG_KEYS) appendFileSync(process.env.BM_DEBUG_KEYS, `${JSON.stringify({ sequence, key: k, listening: Boolean(reader) })}\n`);
    reader?.(k);
  });
}

export function releaseInput(): void {
  if (readerReady) process.stdin.pause();
}

// readKeys feeds keypresses to onKey until it returns true, with the terminal
// in raw mode, and always restores it.
function readKeys(onKey: (key: Key) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    ensureReader();
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stderr.write("\x1b[?25l"); // hide the cursor
    const cleanup = () => {
      reader = undefined;
      process.stdin.setRawMode(false);
      process.stderr.write("\x1b[?25h");
    };
    reader = (key) => {
      try {
        if (onKey(key)) {
          cleanup();
          resolve();
        }
      } catch (err) {
        cleanup();
        reject(err);
      }
    };
  });
}

// Redraws a block of lines in place; clear() erases it.
function painter() {
  let lines = 0;
  const clear = () => {
    if (lines > 0) process.stderr.write(`\x1b[${lines}A\x1b[0J`);
    lines = 0;
  };
  return Object.assign(
    (text: string) => {
      clear();
      process.stderr.write(`${text}\n`);
      lines = text.split("\n").length;
    },
    { clear },
  );
}

// eraseLines removes lines already printed above the cursor, such as the
// summary of a question the user goes back to.
export function eraseLines(n: number): void {
  if (n > 0 && process.stderr.isTTY) process.stderr.write(`\x1b[${n}A\x1b[0J`);
}

// steps runs questions in order. Backspace on one returns to the previous
// one, erasing its answer; on the first it throws Back to the caller.
export async function steps(questions: (() => Promise<void>)[]): Promise<void> {
  let i = 0;
  while (i < questions.length) {
    try {
      await questions[i]!();
      i++;
    } catch (err) {
      if (!(err instanceof Back) || i === 0) throw err;
      i--;
      eraseLines(1);
    }
  }
}

export interface ListOptions {
  // A status line under the options, as in Claude Code's footer.
  footer?: string;
  // Whether backspace returns to the previous question (default true).
  back?: boolean;
  // The option highlighted at first, such as the default.
  cursor?: number;
}

async function list<T>(message: string | undefined, choices: Choice<T>[], multi: boolean, initial: boolean[], opts: ListOptions = {}): Promise<T[]> {
  const back = opts.back ?? true;
  let s: ListState = { cursor: opts.cursor ?? 0, selected: initial, multi, done: false, back };
  const paint = painter();
  const keys = () =>
    multi
      ? `↑/↓ move · space toggle · a all · enter ${s.selected.some(Boolean) ? "confirm" : "takes the highlighted one"}${back ? " · ⌫ back" : ""} · esc cancel`
      : `↑/↓ or 1–9 to choose · enter to select${back ? " · ⌫ back" : ""} · esc to ${back ? "cancel" : "quit"}`;
  const width = Math.max(...choices.map((c) => c.label.length));
  const draw = () => {
    const rows = choices.map((c, i) => {
      const on = i === s.cursor;
      const num = `${i + 1}.`.padEnd(String(choices.length).length + 2);
      const box = multi ? (s.selected[i] ? `${accent("◉")} ` : `${dim("◯")} `) : "";
      const label = c.label.padEnd(width);
      const left = on ? accent(`❯ ${num}`) + box + accent(bold(label)) : `  ${dim(num)}${box}${label}`;
      return ` ${left}   ${dim(c.hint ?? "")}`;
    });
    const cols = process.stderr.columns ?? 100;
    const footer = opts.footer ?? "";
    const k = keys();
    const gap = Math.max(2, cols - 2 - visibleLength(footer) - k.length);
    const bottom = cols - 2 >= visibleLength(footer) + k.length + 2 ? ` ${footer}${" ".repeat(gap)}${dim(k)}` : ` ${footer}\n ${dim(k)}`;
    paint([...(message ? [` ${bold(message)}`, ""] : []), ...rows, "", bottom].join("\n"));
  };
  draw();
  try {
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
  } catch (err) {
    paint.clear();
    throw err;
  }
  const picked = multi ? choices.filter((_, i) => s.selected[i]) : [choices[s.cursor]!];
  paint(` ${accent("⏺")} ${message ? `${message} ` : ""}${bold(picked.map((c) => c.label.trim()).join(", "))}`);
  return picked.map((c) => c.value);
}

export const select = <T>(message: string | undefined, choices: Choice<T>[], opts?: ListOptions): Promise<T> =>
  list(message, choices, false, choices.map(() => false), opts).then((v) => v[0]!);

// initial: true selects everything; a list selects those values, such as
// the answer given before going back.
// duration asks how long each run lasts: a few common lengths, the default
// highlighted, or any other number typed in.
export async function duration(message: string, def: number, validate: (v: string) => string | undefined): Promise<string> {
  const presets = [10, 30, 60, 120];
  const other = -1;
  const choice = await select(
    message,
    [
      ...presets.map((n) => ({ label: `${n}s`, hint: n === def ? "default" : "", value: n })),
      { label: "other…", hint: "type a number of seconds", value: other },
    ],
    { cursor: Math.max(0, presets.indexOf(def)) },
  );
  return choice === other ? input(message, String(def), validate) : String(choice);
}

export const multiselect = <T>(message: string, choices: Choice<T>[], initial: boolean | T[] = true): Promise<T[]> =>
  list(message, choices, true, choices.map((c) => (Array.isArray(initial) ? initial.includes(c.value) : initial)));

// input reads a line; enter alone keeps the default. validate returns an
// error message, or undefined when the value is fine.
export async function input(message: string, def: string, validate: (v: string) => string | undefined): Promise<string> {
  const paint = painter();
  let value = "";
  let problem: string | undefined;
  const draw = () =>
    paint(` ${bold(message)} ${dim(`(enter for ${def} · ⌫ on empty to go back)`)}\n ${accent("❯")} ${value}${problem ? `\n   ${problem}` : ""}`);
  draw();
  await readKeys((key) => {
    if ((key.ctrl && key.name === "c") || key.name === "escape") {
      paint.clear();
      throw new Cancelled();
    }
    if (key.name === "return" || key.name === "enter") {
      problem = validate(value || def);
      if (!problem) return true;
    } else if (key.name === "backspace") {
      if (value === "") {
        paint.clear();
        throw new Back();
      }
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
