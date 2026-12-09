import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const root = resolve(import.meta.dirname, "..", "..");
export const languagesDir = join(root, "languages");
export const stateDir = join(root, ".bench");
export const runLog = join(stateDir, "encore-run.log");

// The app port of `encore run`. 127.0.0.1, not localhost, in case another
// process listens on the same port over IPv6.
export const baseUrl = process.env.BENCH_BASE_URL ?? "http://127.0.0.1:4000";

// PATH with rustup's cargo added, for an Encore daemon started from here.
export function toolEnv(): NodeJS.ProcessEnv {
  const cargo = join(homedir(), ".cargo", "bin");
  return { ...process.env, PATH: `${cargo}:${process.env.PATH ?? ""}` };
}
