// What `bm setup` checks: everything this repo needs to run, from the bottom
// up. A check is data; the report, the fixes and the JSON all come from this
// list. Probes only read, and each one has a timeout, so a hung tool turns
// into a failed check instead of a frozen report. Expected versions are read
// from the repo (go.mod, Cargo.toml, package.json, pyproject.toml), never
// written here.
import { accessSync, constants, existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { dashboardDir, dashboardPort, dashboardUp, depsCurrent, ensureDashboardDeps } from "./dashboard.ts";
import { root, toolEnv } from "./paths.ts";
import { run, which } from "./spawn.ts";

export type Severity = "error" | "warn";

export interface Outcome {
  ok: boolean;
  // What was found: "2.0.6", "missing", "Go 1.26.1, go.mod needs 1.27.4".
  detail: string;
  // Set when the check could not run because one it depends on failed.
  skipped?: string;
}

export interface Repair {
  // The command it runs, shown before it does.
  label: string;
  run: () => Promise<void>;
}

export interface Check {
  id: string;
  label: string;
  group: string;
  severity: Severity;
  // Ids of checks that must pass first; if one failed, this one is skipped.
  needs?: string[];
  probe: () => Promise<Outcome>;
  // Commands to copy and paste to fix it by hand.
  fix: string[];
  // What `bm setup --fix` (or a yes at the prompt) does about it.
  repair?: Repair;
}

const ok = (detail: string): Outcome => ({ ok: true, detail });
const bad = (detail: string): Outcome => ({ ok: false, detail });

// version pulls the first x.y.z out of a tool's output.
export const version = (s: string): string | undefined => s.match(/(\d+\.\d+(?:\.\d+)?)/)?.[1];

// compareVersions orders "1.27.4" against "1.27": negative, 0 or positive.
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

const read = (path: string): string => readFileSync(join(root, path), "utf8");

// The Encore SDK version each language pins. They must agree, and the CLI
// must match them.
export function sdkPins(): Record<string, string | undefined> {
  const pin = (path: string, re: RegExp) => {
    try {
      return read(path).match(re)?.[1];
    } catch {
      return undefined;
    }
  };
  return {
    "languages/go/go.mod": pin("languages/go/go.mod", /sdk\.encore\.dev\/v2 v(\d+\.\d+\.\d+)/),
    "languages/rust/Cargo.toml": pin("languages/rust/Cargo.toml", /encore-dev = "=?(\d+\.\d+\.\d+)"/),
    "languages/bun/package.json": pin("languages/bun/package.json", /"@encore\.dev\/sdk": "\^?(\d+\.\d+\.\d+)"/),
    "languages/node/package.json": pin("languages/node/package.json", /"@encore\.dev\/sdk": "\^?(\d+\.\d+\.\d+)"/),
    "languages/python/pyproject.toml": pin("languages/python/pyproject.toml", /encore-dev==(\d+\.\d+\.\d+)/),
  };
}

const goModVersion = (): string | undefined => read("languages/go/go.mod").match(/^go (\d+\.\d+(?:\.\d+)?)/m)?.[1];

// bm itself runs TypeScript straight from Node (type stripping, on by default
// since Node 23.6) and stores results with node:sqlite.
const MIN_NODE = "23.6.0";

// output runs a tool for its output; a tool that is missing or fails gives "".
async function output(cmd: string, args: string[], cwd = root): Promise<string> {
  const { stdout, stderr, code } = await run(cmd, args, { cwd, env: toolEnv(), allowFail: true });
  return code === 0 ? `${stdout}${stderr}` : "";
}

const cargoPath = join(homedir(), ".cargo", "bin", "cargo");
const hasCargo = async (): Promise<boolean> => (await which("cargo")) || existsSync(cargoPath);

// A tool installed with Homebrew when Homebrew is there.
const brewRepair = (formula: string): Repair | undefined => ({
  label: `brew install ${formula}`,
  run: async () => {
    if (!(await which("brew"))) throw new Error("Homebrew is not installed: https://brew.sh");
    await run("brew", ["install", formula]);
  },
});

// npmCurrent reports whether a node_modules was installed after its lock
// file last changed: npm rewrites node_modules/.package-lock.json on every
// install.
function npmCurrent(dir: string): boolean {
  try {
    return statSync(join(root, dir, "node_modules", ".package-lock.json")).mtimeMs >= statSync(join(root, dir, "package-lock.json")).mtimeMs;
  } catch {
    return false;
  }
}

// installedSdk is the @encore.dev/sdk version installed in a service's
// node_modules, if any.
function installedSdk(dir: string): string | undefined {
  try {
    return (JSON.parse(readFileSync(join(root, dir, "node_modules/@encore.dev/sdk/package.json"), "utf8")) as { version: string }).version;
  } catch {
    return undefined;
  }
}

// daemonPath is the PATH the running Encore daemon was started with, read
// from its process (only that variable), or undefined when no daemon runs.
async function daemonPath(): Promise<string | undefined> {
  const { stdout } = await run("pgrep", ["-f", "encore daemon"], { allowFail: true });
  for (const pid of stdout.split("\n").filter(Boolean)) {
    const ps = await run("ps", ["eww", "-o", "command=", "-p", pid], { allowFail: true });
    // A PATH entry can hold a space ("Android Studio.app"): it runs up to
    // the next " NAME=".
    const m = ps.stdout.match(/(?:^|\s)PATH=(.*?)(?=\s[A-Za-z_][A-Za-z0-9_]*=|\s*$)/);
    if (ps.stdout.includes("encore daemon") && m) return m[1];
  }
  return undefined;
}

const onPath = (path: string, tool: string): boolean =>
  path.split(delimiter).some((dir) => {
    try {
      accessSync(join(dir, tool), constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

// The toolchains `encore run` needs to build and start the services. The
// Encore daemon builds them, so they have to be on its PATH, not only on
// this shell's.
const BUILD_TOOLS = ["go", "bun", "node", "uv", "cargo"];

export const checks: Check[] = [
  // Toolchain
  {
    id: "node",
    label: "Node, for bm, the dashboard and users-node",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = process.versions.node;
      return compareVersions(v, MIN_NODE) >= 0 ? ok(v) : bad(`${v}, bm needs ${MIN_NODE} or later`);
    },
    fix: ["brew install node", "or with asdf/nvm: install Node 24 or later"],
  },
  {
    id: "encore",
    label: "Encore CLI",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = version(await output("encore", ["version"]));
      return v ? ok(v) : bad("missing");
    },
    fix: ["brew install encoredev/tap/encore", "or see https://encore.dev/docs/install"],
  },
  {
    id: "encore-version",
    label: "Encore CLI matches the SDK the services pin",
    group: "Toolchain",
    severity: "error",
    needs: ["encore", "sdk-pins"],
    probe: async () => {
      const want = sdkPins()["languages/go/go.mod"]!;
      const v = version(await output("encore", ["version"]))!;
      return v === want ? ok(v) : bad(`CLI ${v}, the services pin ${want}`);
    },
    fix: ["encore version upgrade   # when the services pin a newer SDK", "or pin the CLI's version in every language (see the sdk pins check)"],
    repair: { label: "encore version upgrade", run: async () => void (await run("encore", ["version", "upgrade"])) },
  },
  {
    id: "go",
    label: "Go, for users-go and bm's load client",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = version(await output("go", ["env", "GOVERSION"]));
      return v ? ok(v) : bad("missing");
    },
    fix: ["brew install go"],
    repair: brewRepair("go"),
  },
  {
    id: "go-version",
    label: "Go is at least the version go.mod asks for",
    group: "Toolchain",
    // With GOTOOLCHAIN=auto (the default), go downloads the newer toolchain
    // itself on first use.
    severity: "warn",
    needs: ["go"],
    probe: async () => {
      const want = goModVersion() ?? "0";
      const v = version(await output("go", ["env", "GOVERSION"]))!;
      return compareVersions(v, want) >= 0 ? ok(`${v} (go.mod: ${want})`) : bad(`${v}, go.mod needs ${want}; go will download it on first build`);
    },
    fix: ["brew upgrade go"],
  },
  {
    id: "bun",
    label: "Bun, for users-bun",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = version(await output("bun", ["--version"]));
      return v ? ok(v) : bad("missing");
    },
    fix: ["brew install oven-sh/bun/bun", "or curl -fsSL https://bun.sh/install | bash"],
    repair: brewRepair("oven-sh/bun/bun"),
  },
  {
    id: "uv",
    label: "uv, for users-python (it fetches Python 3.14)",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = version(await output("uv", ["--version"]));
      return v ? ok(v) : bad("missing");
    },
    fix: ["brew install uv"],
    repair: brewRepair("uv"),
  },
  {
    id: "cargo",
    label: "Rust (cargo), for users-rust",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      if (!(await hasCargo())) return bad("missing");
      return ok(version(await output("cargo", ["--version"])) ?? "installed");
    },
    // rustup's installer changes the shell profile: shown, never run for you.
    fix: ["curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh"],
  },
  {
    id: "oha",
    label: "oha, bm load's HTTP client",
    group: "Toolchain",
    severity: "error",
    probe: async () => {
      const v = version(await output("oha", ["--version"]));
      return v ? ok(v) : bad("missing");
    },
    fix: ["brew install oha", "or cargo install oha"],
    repair: brewRepair("oha"),
  },

  // Encore
  {
    id: "sdk-pins",
    label: "Every language pins the same Encore SDK",
    group: "Encore",
    severity: "error",
    probe: async () => {
      const pins = sdkPins();
      const found = Object.entries(pins);
      const missing = found.filter(([, v]) => !v).map(([f]) => f);
      if (missing.length) return bad(`no pin found in ${missing.join(", ")}`);
      const versions = new Set(found.map(([, v]) => v));
      return versions.size === 1 ? ok([...versions][0]!) : bad(found.map(([f, v]) => `${f.split("/")[1]} ${v}`).join(", "));
    },
    fix: ["set the same version in languages/*/ (go get sdk.encore.dev/v2@vX, Cargo.toml, package.json, pyproject.toml)"],
  },
  {
    id: "components",
    label: "Encore components this app needs (local Postgres, runtimes)",
    group: "Encore",
    severity: "error",
    needs: ["encore"],
    probe: async () => {
      const missing = await missingComponents();
      return missing.length ? bad(`not installed: ${missing.join(", ")}`) : ok("installed");
    },
    fix: ["encore component add <name>   # see encore component list"],
    repair: {
      label: "encore component add <the missing ones>",
      run: async () => {
        const missing = await missingComponents();
        if (missing.length) await run("encore", ["component", "add", ...missing], { cwd: root });
      },
    },
  },
  {
    id: "daemon-path",
    label: "The Encore daemon sees the toolchains",
    group: "Encore",
    severity: "error",
    probe: async () => {
      const path = await daemonPath();
      if (path === undefined) return ok("no daemon running; `bm up` starts one with this shell's PATH");
      // Encore also finds cargo in rustup's ~/.cargo/bin when it is not on PATH.
      const missing = BUILD_TOOLS.filter((t) => !onPath(path, t) && !(t === "cargo" && existsSync(cargoPath)));
      return missing.length ? bad(`not on the daemon's PATH: ${missing.join(", ")}`) : ok("all on its PATH");
    },
    // Restarting the daemon stops a running app, so it is not done for you.
    fix: ["bm down && pkill -f 'encore daemon'", "then, from a shell where the tools are on PATH: bm up"],
  },

  // Repo
  {
    id: "deps-dashboard",
    label: "Dashboard packages installed (dashboard/node_modules)",
    group: "Repo",
    severity: "error",
    probe: async () => (depsCurrent() ? ok("in sync with package-lock.json") : bad(existsSync(join(dashboardDir, "node_modules")) ? "older than package-lock.json" : "not installed")),
    fix: ["cd dashboard && npm ci"],
    repair: { label: "npm ci (dashboard)", run: ensureDashboardDeps },
  },
  {
    id: "deps-node",
    label: "users-node packages installed",
    group: "Repo",
    severity: "error",
    probe: async () => (npmCurrent("languages/node") ? ok("in sync with package-lock.json") : bad(installedSdk("languages/node") ? "older than package-lock.json" : "not installed")),
    fix: ["cd languages/node && npm ci"],
    repair: { label: "npm ci (languages/node)", run: async () => void (await run("npm", ["ci", "--no-audit", "--no-fund"], { cwd: join(root, "languages/node") })) },
  },
  {
    id: "deps-bun",
    label: "users-bun packages installed",
    group: "Repo",
    severity: "error",
    needs: ["bun"],
    probe: async () => {
      // Bun leaves no install marker, so compare the SDK it installed with the pin.
      const have = installedSdk("languages/bun");
      const want = sdkPins()["languages/bun/package.json"];
      if (!have) return bad("not installed");
      return have === want ? ok(`@encore.dev/sdk ${have}`) : bad(`@encore.dev/sdk ${have} installed, package.json pins ${want}`);
    },
    fix: ["cd languages/bun && bun install --frozen-lockfile"],
    repair: { label: "bun install --frozen-lockfile (languages/bun)", run: async () => void (await run("bun", ["install", "--frozen-lockfile"], { cwd: join(root, "languages/bun"), env: toolEnv() })) },
  },

  // Optional
  {
    id: "bm-on-path",
    label: "`bm` runs from any folder",
    group: "Optional",
    severity: "warn",
    probe: async () => ((await which("bm")) ? ok("on PATH") : bad("not on PATH; ./bm works from the repo root")),
    fix: [`ln -sf "${join(root, "bm")}" /opt/homebrew/bin/bm   # or ~/.local/bin`],
  },
  {
    id: "dashboard-port",
    label: `Port ${dashboardPort} free for the dashboard`,
    group: "Optional",
    severity: "warn",
    probe: async () => {
      if (await dashboardUp()) return ok("our dashboard is running there");
      const { stdout } = await run("lsof", ["-nP", `-iTCP:${dashboardPort}`, "-sTCP:LISTEN", "-t"], { allowFail: true });
      return stdout.trim() ? bad(`another process (pid ${stdout.trim().split("\n")[0]}) listens on it`) : ok("free");
    },
    fix: [`BM_UI_PORT=3200 bm up   # or stop the other process`],
  },
];

async function missingComponents(): Promise<string[]> {
  const out = await output("encore", ["component", "list"]);
  return out
    .split("\n")
    .filter((l) => l.includes("needed by this app") && !l.includes("installed"))
    .map((l) => l.trim().split(/\s+/)[0]!)
    .filter(Boolean);
}

export interface Result {
  check: Check;
  outcome: Outcome;
}

const TIMEOUT_MS = 15_000;

// withTimeout turns a probe that hangs or throws into a failed outcome.
async function probe(check: Check): Promise<Outcome> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<Outcome>((resolve) => {
    timer = setTimeout(() => resolve(bad(`no answer after ${TIMEOUT_MS / 1000}s`)), TIMEOUT_MS);
  });
  try {
    return await Promise.race([check.probe().catch((err: Error) => bad(err.message)), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

// runChecks probes every check, independent ones in parallel; a check whose
// dependency failed is skipped, naming it. onDone sees each result as it
// lands.
export async function runChecks(list: Check[], onDone?: (r: Result) => void): Promise<Result[]> {
  const results = new Map<string, Promise<Result>>();
  const start = (check: Check): Promise<Result> => {
    let p = results.get(check.id);
    if (p) return p;
    p = (async () => {
      for (const dep of check.needs ?? []) {
        const d = list.find((c) => c.id === dep);
        if (!d) continue;
        const r = await start(d);
        if (!r.outcome.ok) {
          const res = { check, outcome: { ok: false, detail: "", skipped: d.id } };
          onDone?.(res);
          return res;
        }
      }
      const res = { check, outcome: await probe(check) };
      onDone?.(res);
      return res;
    })();
    results.set(check.id, p);
    return p;
  };
  return Promise.all(list.map(start));
}
