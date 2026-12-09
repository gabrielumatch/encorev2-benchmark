import { spawn as nodeSpawn, type ChildProcess } from "node:child_process";
import { CliError } from "./errors.ts";

// Children still running, so main.ts can stop them on Ctrl-C.
export const children = new Set<ChildProcess>();

export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  // Resolve with the result instead of throwing on a non-zero exit.
  allowFail?: boolean;
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

// run executes a program with an argument array (never a shell string) and
// captures its output. A non-zero exit throws, naming the command.
export function run(cmd: string, args: string[], opts: RunOptions = {}): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const child = nodeSpawn(cmd, args, {
      cwd: opts.cwd,
      env: opts.env ?? process.env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    children.add(child);
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", (err) => {
      children.delete(child);
      reject(new CliError(`could not run ${cmd}: ${err.message}`));
    });
    child.on("close", (code, signal) => {
      children.delete(child);
      const result = { code: code ?? (signal ? 128 : 1), stdout, stderr };
      if (result.code !== 0 && !opts.allowFail) {
        const detail = (stderr || stdout).trim().split("\n").slice(-5).join("\n");
        reject(new CliError(`${cmd} ${args.join(" ")} exited with ${result.code}${detail ? `:\n${detail}` : ""}`));
        return;
      }
      resolve(result);
    });
  });
}

// which reports whether a program is on the PATH.
export async function which(cmd: string): Promise<boolean> {
  const { code } = await run("/usr/bin/which", [cmd], { allowFail: true });
  return code === 0;
}

// requireTools fails before any side effect when a prerequisite is missing.
export async function requireTools(tools: Record<string, string>): Promise<void> {
  for (const [tool, fix] of Object.entries(tools)) {
    if (!(await which(tool))) throw new CliError(`${tool} is not installed. ${fix} \`bm setup\` checks everything the repo needs.`);
  }
}

// ensureOha installs oha, bm's load client, with Homebrew when it is missing,
// so a first `bm load` needs no setup step.
export async function ensureOha(info: (msg: string) => void): Promise<void> {
  if (await which("oha")) return;
  if (!(await which("brew"))) throw new CliError("oha (bm's load client) is not installed. Install it with `cargo install oha` or from https://github.com/hatoo/oha/releases.");
  info("installing oha, bm's load client (brew install oha)…");
  await run("brew", ["install", "oha"]);
}
