import "server-only";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join, resolve } from "node:path";
import { LANGS, TESTS } from "./catalog";

// The repo around the dashboard, and the files `bm load` keeps in .bench/.
export const repoRoot = resolve(process.cwd(), "..");
const stateDir = join(repoRoot, ".bench");
const liveFile = join(stateDir, "load-progress.json");
const lockFile = join(stateDir, "load.lock");
const appUrl = process.env.BENCH_BASE_URL ?? "http://127.0.0.1:4000";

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
  status: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  finishedAt?: string;
  seconds: number;
  concurrency: number;
  steps: LiveStep[];
  runId?: number;
  error?: string;
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// readLive is the running (or last) load test. One whose process is gone
// while it still says running was stopped (Ctrl-C, or the Stop button).
export function readLive(): LiveState | null {
  try {
    const s = JSON.parse(readFileSync(liveFile, "utf8")) as LiveState;
    if (s.status === "running" && !alive(s.pid)) s.status = "stopped";
    return s;
  } catch {
    return null;
  }
}

export function loadRunning(): boolean {
  try {
    const pid = Number(readFileSync(lockFile, "utf8"));
    return pid > 0 && alive(pid);
  } catch {
    return false;
  }
}

// probeApp asks each service's /ping on a new connection. Never call it
// during a load test: it would add requests to the service being measured.
export async function probeApp(): Promise<Record<string, boolean>> {
  const one = (lang: string) =>
    new Promise<boolean>((done) => {
      const req = request(`${appUrl}/users-${lang}/users-${lang}/ping`, { agent: false }, (res) => {
        let body = "";
        res.setEncoding("utf8");
        res.on("data", (d) => (body += d));
        res.on("end", () => {
          clearTimeout(timer);
          try {
            done(res.statusCode === 200 && JSON.parse(body).ok === true);
          } catch {
            done(false);
          }
        });
      });
      const timer = setTimeout(() => {
        req.destroy();
        done(false);
      }, 1500);
      req.on("error", () => {
        clearTimeout(timer);
        done(false);
      });
      req.end();
    });
  const res = await Promise.all(LANGS.map(one));
  return Object.fromEntries(LANGS.map((l, i) => [l, res[i]!]));
}

export interface RunRequest {
  langs: string[];
  tests: string[];
  seconds: number;
}

// validateRun checks a run request against the catalog: an error, or null.
export function validateRun(body: unknown): { ok: RunRequest } | { error: string } {
  const b = body as Partial<RunRequest> | null;
  const langs = Array.isArray(b?.langs) ? b.langs : [];
  const tests = Array.isArray(b?.tests) ? b.tests : [];
  const seconds = Number(b?.seconds);
  if (langs.length === 0 || !langs.every((l) => (LANGS as readonly string[]).includes(l))) return { error: "pick at least one language" };
  if (tests.length === 0 || !tests.every((t) => (TESTS as readonly string[]).includes(t))) return { error: "pick at least one test" };
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 3600) return { error: "seconds must be an integer from 1 to 3600" };
  return { ok: { langs, tests, seconds } };
}

// startRun runs `bm load` detached, so it keeps going if the page closes; it
// writes the progress file this dashboard polls, and stores its results.
export function startRun(r: RunRequest): number {
  mkdirSync(stateDir, { recursive: true });
  const out = openSync(join(stateDir, "load-ui.log"), "a");
  const env = { ...process.env };
  delete env.NODE_OPTIONS; // Next's, not bm's
  const child = spawn(join(repoRoot, "bm"), ["load", "-s", r.langs.join(","), "-t", r.tests.join(","), "--seconds", String(r.seconds)], {
    cwd: repoRoot,
    env,
    detached: true,
    stdio: ["ignore", out, out],
  });
  child.unref();
  return child.pid ?? 0;
}

// stopRun sends SIGTERM to the running bm load, which stops its load client and releases
// its lock. Nothing is stored for a stopped run.
export function stopRun(): boolean {
  const s = readLive();
  if (!s || s.status !== "running") return false;
  try {
    process.kill(s.pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

export const bmInstalled = (): boolean => existsSync(join(repoRoot, "bm"));
