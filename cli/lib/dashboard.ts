import { spawn } from "node:child_process";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { dbPath } from "./db.ts";
import { root, stateDir } from "./paths.ts";

// The results dashboard (dashboard/, Next.js). `bm up` starts it in the
// background next to the app and `bm down` stops it. It is not part of the
// Encore app. Idle, it uses no CPU, so it can stay up during load tests.
export const dashboardDir = join(root, "dashboard");
export const dashboardPort = Number(process.env.BM_UI_PORT ?? 3100);
export const dashboardUrl = `http://localhost:${dashboardPort}`;
export const dashboardLog = join(stateDir, "dashboard.log");
const pidFile = join(stateDir, "dashboard.pid");

export const dashboardInstalled = (): boolean => existsSync(join(dashboardDir, "node_modules"));

// dashboardUp reports whether our dashboard answers on its port, on a new
// connection, checking its health route so another server there does not count.
export function dashboardUp(timeoutMs = 1500): Promise<boolean> {
  return new Promise((resolve) => {
    const req = request(`http://127.0.0.1:${dashboardPort}/api/health`, { agent: false }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (d) => (body += d));
      res.on("end", () => {
        clearTimeout(timer);
        try {
          resolve(res.statusCode === 200 && JSON.parse(body).app === "bench-dashboard");
        } catch {
          resolve(false);
        }
      });
    });
    const timer = setTimeout(() => {
      req.destroy();
      resolve(false);
    }, timeoutMs);
    req.on("error", () => {
      clearTimeout(timer);
      resolve(false);
    });
    req.end();
  });
}

// startDashboard runs `next dev` detached, in its own process group, so it
// outlives this command; its pid goes in .bench/dashboard.pid for stopDashboard.
export function startDashboard(): void {
  mkdirSync(stateDir, { recursive: true });
  const out = openSync(dashboardLog, "a");
  const child = spawn("npm", ["run", "dev", "--", "--port", String(dashboardPort), "--hostname", "127.0.0.1"], {
    cwd: dashboardDir,
    env: { ...process.env, BENCH_DB: dbPath },
    detached: true,
    stdio: ["ignore", out, out],
  });
  writeFileSync(pidFile, String(child.pid));
  child.unref();
}

// stopDashboard ends the process group startDashboard started. It reports
// whether there was one.
export function stopDashboard(): boolean {
  let pid: number;
  try {
    pid = Number(readFileSync(pidFile, "utf8"));
  } catch {
    return false;
  }
  rmSync(pidFile, { force: true });
  try {
    process.kill(-pid, "SIGTERM");
    return true;
  } catch {
    return false;
  }
}

export function openInBrowser(url: string): void {
  spawn("open", [url], { stdio: "ignore", detached: true }).unref();
}
