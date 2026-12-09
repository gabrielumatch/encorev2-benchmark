import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDir } from "./paths.ts";

// The state of the running (or last) `bm load`, in .bench/load-progress.json,
// for the dashboard to show while it runs, whoever started it. Written whole
// and renamed into place, so a reader never sees half a file.
export const liveFile = join(stateDir, "load-progress.json");

export interface LiveStep {
  lang: string;
  test: string;
  status: "pending" | "running" | "done";
  startedAt?: string;
  rps?: number;
  p99?: number;
  failed?: number;
}

export interface LiveState {
  pid: number;
  status: "running" | "done" | "failed";
  startedAt: string;
  finishedAt?: string;
  seconds: number;
  concurrency: number;
  steps: LiveStep[];
  runId?: number;
  error?: string;
}

export class LiveStatus {
  readonly state: LiveState;
  private readonly file: string;

  constructor(steps: { lang: string; test: string }[], seconds: number, concurrency: number, file = liveFile) {
    this.file = file;
    this.state = {
      pid: process.pid,
      status: "running",
      startedAt: new Date().toISOString(),
      seconds,
      concurrency,
      steps: steps.map((s) => ({ ...s, status: "pending" })),
    };
    this.write();
  }

  start(i: number): void {
    Object.assign(this.state.steps[i]!, { status: "running", startedAt: new Date().toISOString() });
    this.write();
  }

  finish(i: number, r: { rps: number; p99: number; failed: number }): void {
    Object.assign(this.state.steps[i]!, { status: "done", ...r });
    this.write();
  }

  end(result: { runId?: number; error?: string }): void {
    Object.assign(this.state, { status: result.error ? "failed" : "done", finishedAt: new Date().toISOString() }, result);
    this.write();
  }

  private write(): void {
    try {
      mkdirSync(stateDir, { recursive: true });
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.state));
      renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // The status file is a convenience; never fail a load test over it.
    }
  }
}
