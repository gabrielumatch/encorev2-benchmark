import { dim } from "./log.ts";

const fmtDuration = (secs: number): string => {
  const s = Math.max(0, Math.round(secs));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m${String(s % 60).padStart(2, "0")}s` : `${Math.floor(m / 60)}h${String(m % 60).padStart(2, "0")}m`;
};

const bar = (fraction: number, width = 20): string => {
  const filled = Math.round(Math.min(1, Math.max(0, fraction)) * width);
  return "█".repeat(filled) + "░".repeat(width - filled);
};

// Progress shows which step of a sequence is running, how far it is, and the
// time left, on stderr. On a TTY it redraws one line every second; elsewhere
// (pipes, CI, agents) it prints one plain line per step, with no ANSI codes.
export class Progress {
  private readonly live = process.stderr.isTTY && !process.env.NO_COLOR && !process.env.CI;
  private done = 0;
  private spentSecs = 0;
  private current?: { label: string; started: number; expectedSecs: number };
  private timer?: NodeJS.Timeout;

  private readonly total: number;
  // The expected length of one step, for the estimate before any has finished.
  private readonly expectedSecs: number;

  constructor(total: number, expectedSecs: number) {
    this.total = total;
    this.expectedSecs = expectedSecs;
  }

  start(label: string): void {
    this.current = { label, started: performance.now(), expectedSecs: this.expectedSecs };
    if (!this.live) {
      process.stderr.write(`[${this.done + 1}/${this.total}] ${label} (~${fmtDuration(this.expectedSecs)}, ${fmtDuration(this.remainingSecs())} left)\n`);
      return;
    }
    this.draw();
    this.timer = setInterval(() => this.draw(), 1000);
  }

  // finish ends the current step. Call it before printing the step's result,
  // so the result line doesn't mix with the progress line.
  finish(): void {
    if (!this.current) return;
    this.spentSecs += (performance.now() - this.current.started) / 1000;
    this.done++;
    this.current = undefined;
    this.clear();
  }

  stop(): void {
    this.clear();
  }

  private clear(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.live) process.stderr.write("\r\x1b[2K");
  }

  // The average of the finished steps once there is one, else the estimate.
  private perStepSecs(): number {
    return this.done > 0 ? this.spentSecs / this.done : this.expectedSecs;
  }

  private remainingSecs(): number {
    const cur = this.current;
    const elapsed = cur ? (performance.now() - cur.started) / 1000 : 0;
    const left = this.total - this.done - (cur ? 1 : 0);
    return left * this.perStepSecs() + (cur ? Math.max(0, this.perStepSecs() - elapsed) : 0);
  }

  private draw(): void {
    const cur = this.current;
    if (!cur) return;
    const elapsed = (performance.now() - cur.started) / 1000;
    const step = Math.min(1, elapsed / this.perStepSecs());
    const overall = (this.done + step) / this.total;
    const line =
      `[${this.done + 1}/${this.total}] ${cur.label.padEnd(26)} ${bar(step)} ` +
      `${fmtDuration(elapsed)}/${fmtDuration(this.perStepSecs())} ` +
      dim(`· total ${Math.floor(overall * 100)}% · ${fmtDuration(this.remainingSecs())} left`);
    process.stderr.write(`\r\x1b[2K${line}`);
  }
}

const FRAMES = ["⠋", "⠙", "⠹", "⠸", "⠼", "⠴", "⠦", "⠧", "⠇", "⠏"];

// Spinner keeps one live status line at the bottom on a TTY, with log lines
// printed above it. Without a TTY, log lines print and the status is dropped.
export class Spinner {
  private readonly live = process.stderr.isTTY && !process.env.NO_COLOR && !process.env.CI;
  private text = "";
  private frame = 0;
  private timer?: NodeJS.Timeout;

  set(text: string): void {
    this.text = text;
    if (!this.live) return;
    this.timer ??= setInterval(() => this.draw(), 100);
    this.draw();
  }

  log(line: string): void {
    if (this.live) process.stderr.write("\r\x1b[2K");
    process.stderr.write(`${line}\n`);
    if (this.live && this.text) this.draw();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
    if (this.live) process.stderr.write("\r\x1b[2K");
  }

  private draw(): void {
    this.frame = (this.frame + 1) % FRAMES.length;
    const cols = process.stderr.columns ?? 120;
    const plain = this.text.replace(/\x1b\[[0-9;]*m/g, "");
    const text = plain.length > cols - 3 ? `${plain.slice(0, cols - 4)}…` : this.text;
    process.stderr.write(`\r\x1b[2K${FRAMES[this.frame]} ${text}`);
  }
}
