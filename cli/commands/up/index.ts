import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import type { Command } from "../../lib/command.ts";
import { CliError, UsageError } from "../../lib/errors.ts";
import { answers } from "../../lib/http.ts";
import { dim, green, info, step } from "../../lib/log.ts";
import { Spinner } from "../../lib/progress.ts";
import { readFileSync } from "node:fs";
import { root, runLog, stateDir, toolEnv } from "../../lib/paths.ts";
import { discoverServices, resolveServices, splitList } from "../../lib/services.ts";
import { requireTools, run } from "../../lib/spawn.ts";
import { allUp } from "../../lib/state.ts";
import { dashboardInstalled, dashboardLog, dashboardUp, dashboardUrl, startDashboard } from "../../lib/dashboard.ts";

// waitForDashboard waits until the dashboard answers; its first page compiles
// on the first request, so this also warms it up.
export async function waitForDashboard(timeout: number): Promise<void> {
  const deadline = Date.now() + timeout * 1000;
  while (!(await dashboardUp())) {
    if (Date.now() > deadline) throw new CliError(`the dashboard did not answer after ${timeout}s. See ${dashboardLog}.`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

// lastLogLine is the latest line of the encore run log, such as the build
// step in progress, cut to fit the terminal.
function lastLogLine(): string {
  try {
    const lines = readFileSync(runLog, "utf8").trimEnd().split("\n");
    const last = (lines.at(-1) ?? "").replace(/\x1b\[[0-9;]*m/g, "").trim();
    const room = Math.max(10, (process.stderr.columns ?? 100) - 70);
    return last.length > room ? `${last.slice(0, room - 1)}…` : last;
  } catch {
    return "";
  }
}

// sessionOpen reports whether `encore run` already has a session for this app.
export async function sessionOpen(): Promise<boolean> {
  const { stdout } = await run("encore", ["run", "list"], { cwd: root, allowFail: true });
  return stdout.split("\n").slice(1).some((l) => l.trim() !== "");
}

export const up: Command = {
  id: "up",
  summary: "Start the app with `encore run` and the results dashboard in the background; wait until they answer",
  effect: "local write",
  usage: "bm up [--services <list>] [--timeout <seconds>] [--no-dashboard]",
  flags: {
    services: { type: "string", short: "s", multiple: true, description: "Services to wait for. Default: all" },
    timeout: { type: "string", default: "300", description: "Seconds to wait for the services (builds included)" },
    "no-dashboard": { type: "boolean", description: "Do not start the results dashboard" },
  },
  examples: ["bm up", "bm up -s go,rust --timeout 120"],
  menu: { label: "Start the app", show: (s) => !allUp(s) || !s.dashboard },
  async run(values) {
    const svcs = resolveServices(splitList(values.services as string[]), discoverServices());
    const timeout = Number(values.timeout);
    if (!Number.isInteger(timeout) || timeout < 1) throw new UsageError(`--timeout must be a positive integer, got "${values.timeout}"`);
    await requireTools({ encore: "Install it from https://encore.dev/docs/install." });

    if (await sessionOpen()) {
      step("an encore run session is already open");
    } else {
      mkdirSync(stateDir, { recursive: true });
      const out = openSync(runLog, "a");
      // Detached, so the session outlives this command; `bm down` stops it.
      const child = spawn("encore", ["run", "--ui", "plain"], { cwd: root, env: toolEnv(), detached: true, stdio: ["ignore", out, out] });
      child.unref();
      step(`started encore run (log: ${runLog})`);
    }

    // The dashboard starts alongside, so it compiles while the services build.
    const withDashboard = !values["no-dashboard"] && dashboardInstalled();
    if (withDashboard && !(await dashboardUp())) {
      startDashboard();
      step(`started the dashboard (log: ${dashboardLog})`);
    } else if (!values["no-dashboard"] && !dashboardInstalled()) {
      step("dashboard not installed, skipped: (cd dashboard && npm install)");
    }

    const started = Date.now();
    const deadline = started + timeout * 1000;
    const waiting = new Set(svcs);
    const live = new Spinner();
    try {
      while (waiting.size > 0) {
        await Promise.all([...waiting].map(async (s) => {
          if (await answers(s)) {
            waiting.delete(s);
            live.log(`${green("✔")} ${s.id} is up ${dim(`(${Math.round((Date.now() - started) / 1000)}s)`)}`);
          }
        }));
        if (waiting.size === 0) break;
        if (Date.now() > deadline) {
          throw new CliError(`not up after ${timeout}s: ${[...waiting].map((s) => s.id).join(", ")}. See ${runLog}.`);
        }
        live.set(`starting · ${svcs.length - waiting.size}/${svcs.length} up · waiting for ${[...waiting].map((s) => s.id).join(", ")} · ${Math.round((Date.now() - started) / 1000)}s ${dim(lastLogLine())}`);
        await new Promise((r) => setTimeout(r, 1000));
      }
    } finally {
      live.stop();
    }
    info(`all ${svcs.length} services are up`);
    if (withDashboard) {
      await waitForDashboard(Math.max(30, Math.ceil((deadline - Date.now()) / 1000)));
      info(`dashboard at ${dashboardUrl}`);
    }
    return 0;
  },
};
