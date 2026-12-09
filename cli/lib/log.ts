// Everything here writes to stderr: stdout is reserved for command results.

const color = process.stderr.isTTY && !process.env.NO_COLOR;
const paint = (code: string, s: string): string => (color ? `\x1b[${code}m${s}\x1b[0m` : s);

export const dim = (s: string): string => paint("2", s);
export const bold = (s: string): string => paint("1", s);
export const red = (s: string): string => paint("31", s);
export const green = (s: string): string => paint("32", s);
// The accent color: a warm orange, as in Claude Code.
export const accent = (s: string): string => paint("38;2;215;119;87", s);
export const visibleLength = (s: string): number => s.replace(/\x1b\[[0-9;]*m/g, "").length;

export function info(message: string): void {
  process.stderr.write(`${message}\n`);
}

export function step(message: string): void {
  process.stderr.write(`${dim("▸")} ${message}\n`);
}

export function error(message: string): void {
  process.stderr.write(`${red("error:")} ${message}\n`);
}

// Times an async step and logs how long it took.
export async function timed<T>(label: string, fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  step(label);
  const result = await fn();
  step(`${label} ${dim(`(${((performance.now() - start) / 1000).toFixed(1)}s)`)}`);
  return result;
}
