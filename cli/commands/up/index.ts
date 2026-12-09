import { spawn } from "node:child_process";
import { mkdirSync, openSync } from "node:fs";
import type { Command } from "../../lib/command.ts";
import { CliError, UsageError } from "../../lib/errors.ts";
import { answers } from "../../lib/http.ts";
import { info, step } from "../../lib/log.ts";
import { root, runLog, stateDir, toolEnv } from "../../lib/paths.ts";
import { discoverServices, resolveServices, splitList } from "../../lib/services.ts";
import { requireTools, run } from "../../lib/spawn.ts";

// sessionOpen reports whether `encore run` already has a session for this app.
export async function sessionOpen(): Promise<boolean> {
  const { stdout } = await run("encore", ["run", "list"], { cwd: root, allowFail: true });
  return stdout.split("\n").slice(1).some((l) => l.trim() !== "");
}

export const up: Command = {
  id: "up",
  summary: "Start the app with `encore run` in the background and wait until the services answer",
  effect: "local write",
  usage: "bm up [--services <list>] [--timeout <seconds>]",
  flags: {
    services: { type: "string", short: "s", multiple: true, description: "Services to wait for. Default: all" },
    timeout: { type: "string", default: "300", description: "Seconds to wait for the services (builds included)" },
  },
  examples: ["bm up", "bm up -s go,rust --timeout 120"],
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

    const deadline = Date.now() + timeout * 1000;
    const waiting = new Set(svcs);
    while (waiting.size > 0) {
      for (const s of [...waiting]) {
        if (await answers(s)) {
          waiting.delete(s);
          step(`${s.name} is up`);
        }
      }
      if (waiting.size === 0) break;
      if (Date.now() > deadline) {
        throw new CliError(`not up after ${timeout}s: ${[...waiting].map((s) => s.name).join(", ")}. See ${runLog}.`);
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    info(`all ${svcs.length} services are up`);
    return 0;
  },
};
