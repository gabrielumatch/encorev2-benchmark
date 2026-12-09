import { accent, bold, dim } from "./log.ts";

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

// Progress shows the step running, its bar, and below it the whole run: how
// much is done, the time left and what runs next. On a TTY it is a live block
// of two lines, redrawn every 100 ms under the results; elsewhere (pipes, CI,
// agents) it prints one plain line per step, with no ANSI codes.
export class Progress {
  private readonly live = process.stderr.isTTY && !process.env.NO_COLOR && !process.env.CI;
  private done = 0;
  private spentSecs = 0;
  private current?: { label: string; next?: string; started: number };
  private timer?: NodeJS.Timeout;
  private drawn = false;
  private frame = 0;
  private readonly total: number;
  // The expected length of one step, for the estimate before any has finished.
  private readonly expectedSecs: number;

  constructor(total: number, expectedSecs: number) {
    this.total = total;
    this.expectedSecs = expectedSecs;
  }

  start(label: string, next?: string): void {
    this.current = { label, next, started: performance.now() };
    if (!this.live) {
      process.stderr.write(`[${this.done + 1}/${this.total}] ${label} (~${fmtDuration(this.perStepSecs())}, ${fmtDuration(this.remainingSecs())} left)\n`);
      return;
    }
    this.draw();
    this.timer = setInterval(() => this.draw(), 100);
  }

  // finish ends the current step and erases the block, so the step's result
  // prints where the block was.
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
    if (this.live && this.drawn) process.stderr.write("\r\x1b[1A\x1b[0J");
    this.drawn = false;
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
    this.frame = (this.frame + 1) % FRAMES.length;
    const elapsed = (performance.now() - cur.started) / 1000;
    const step = Math.min(1, elapsed / this.perStepSecs());
    const overall = (this.done + step) / this.total;
    const line1 = ` ${accent(FRAMES[this.frame]!)} ${bold(cur.label.padEnd(28))} ${accent(bar(step, 24))} ${fmtDuration(elapsed)} / ${fmtDuration(this.perStepSecs())}`;
    const line2 =
      `   ${dim("total")} ${bar(overall, 24)} ${bold(`${Math.floor(overall * 100)}%`)} ` +
      dim(`· ${this.done}/${this.total} done · ${fmtDuration(this.remainingSecs())} left${cur.next ? ` · next: ${cur.next}` : ""}`);
    process.stderr.write(`${this.drawn ? "\r\x1b[1A\x1b[0J" : ""}${line1}\n${line2}`);
    this.drawn = true;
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
