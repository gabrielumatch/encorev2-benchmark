import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Command } from "../../lib/command.ts";
import { CliError, UsageError } from "../../lib/errors.ts";
import { info } from "../../lib/log.ts";
import { root, stateDir } from "../../lib/paths.ts";
import { dbPath } from "../../lib/db.ts";

export const dashboardDir = join(root, "dashboard");

// ui serves the dashboard (dashboard/, Next.js) on its own port. It is not
// part of the Encore app, so it never runs under `encore run` during a
// benchmark; start it when you want to look at results.
export const ui: Command = {
  id: "ui",
  summary: "Open the results dashboard (Next.js) at http://localhost:3100",
  effect: "read-only",
  usage: "bm ui [--port <n>] [--no-open]",
  flags: {
    port: { type: "string", default: "3100", description: "Port for the dashboard" },
    "no-open": { type: "boolean", description: "Do not open the browser" },
  },
  examples: ["bm ui", "bm ui --port 3200 --no-open"],
  menu: { label: "Open the results dashboard" },
  async run(values) {
    const port = String(values.port);
    if (!/^[0-9]{2,5}$/.test(port)) throw new UsageError(`--port must be a port number, got "${port}"`);
    if (!existsSync(join(dashboardDir, "node_modules"))) {
      throw new CliError(`the dashboard's dependencies are not installed. Run: (cd dashboard && npm install)`);
    }
    if (existsSync(join(stateDir, "load.lock"))) {
      info("note: a load test is running; the dashboard's compile uses CPU and may skew it");
    }
    const url = `http://localhost:${port}`;
    info(`dashboard at ${url} (reads ${dbPath}); Ctrl-C to stop`);
    if (!values["no-open"]) setTimeout(() => spawn("open", [url], { stdio: "ignore", detached: true }).unref(), 3000);
    const child = spawn("npm", ["run", "dev", "--", "--port", port], {
      cwd: dashboardDir,
      env: { ...process.env, BENCH_DB: dbPath },
      stdio: "inherit",
    });
    return new Promise((resolve) => child.on("close", (code) => resolve(code ?? 0)));
  },
};
