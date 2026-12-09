import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { ohaArgs, parseOha, warmupArgs, type LoadResult } from "../../lib/oha.ts";
import type { Command } from "../../lib/command.ts";
import { CliError, UsageError } from "../../lib/errors.ts";
import { answers, directUrl, processUrl } from "../../lib/http.ts";
import { info } from "../../lib/log.ts";
import { dbPath, machine, saveRun } from "../../lib/db.ts";
import { implFor } from "../../lib/impl.ts";
import { root, stateDir } from "../../lib/paths.ts";
import { duration, multiselect, steps } from "../../lib/prompt.ts";
import { Progress } from "../../lib/progress.ts";
import { LiveStatus } from "../../lib/live.ts";
import { bodies } from "../../lib/bodies.ts";
import { loadgenBinary, seedUsers } from "../../lib/crud.ts";
import { processAddr, rssMb } from "../../lib/rss.ts";
import { discoverServices, resolveServices, splitList, type Service } from "../../lib/services.ts";
import { ensureOha, requireTools, run } from "../../lib/spawn.ts";
import { loadTests, resolveTests, testGroups, type LoadTest } from "../../lib/tests.ts";

const WARMUP_REQUESTS = 50;

export interface LoadOptions {
  services: Service[];
  tests: LoadTest[];
  seconds: number;
  concurrency: number;
  cpuN: number;
  // process: straight to each service's process; app: through the app port.
  via: "process" | "app";
}

export interface LoadRow extends LoadResult {
  service: string;
  test: string;
  // Resident memory of the service process right after this test, in MB.
  rssMb: number | null;
}

// positiveInt validates a numeric flag before anything runs.
export function positiveInt(name: string, raw: unknown, max: number): number {
  const s = String(raw);
  if (!/^[0-9]+$/.test(s) || Number(s) < 1 || Number(s) > max) {
    throw new UsageError(`--${name} must be an integer from 1 to ${max}, got "${s}"`);
  }
  return Number(s);
}

// secondsProblem validates the seconds prompt: an error message, or undefined.
export function secondsProblem(v: string): string | undefined {
  try {
    positiveInt("seconds", v, 3600);
    return undefined;
  } catch (err) {
    return (err as Error).message;
  }
}

// gitState is the commit the services ran, and whether it had uncommitted
// changes, so each stored run says which code it measured.
async function gitState(): Promise<{ gitSha: string | null; gitDirty: boolean }> {
  const sha = await run("git", ["rev-parse", "--short", "HEAD"], { cwd: root, allowFail: true });
  if (sha.code !== 0) return { gitSha: null, gitDirty: false };
  const status = await run("git", ["status", "--porcelain", "--", "languages"], { cwd: root, allowFail: true });
  return { gitSha: sha.stdout.trim(), gitDirty: status.stdout.trim() !== "" };
}

// takeLoadLock makes sure only one load test runs at a time: two at once
// share the CPU and skew each other's numbers. A lock left by a process that
// no longer runs is taken over.
export function takeLoadLock(file = join(stateDir, "load.lock")): Disposable {
  mkdirSync(stateDir, { recursive: true });
  try {
    const pid = Number(readFileSync(file, "utf8"));
    if (pid && pid !== process.pid) {
      try {
        process.kill(pid, 0);
        throw new CliError(`another bm load is already running (pid ${pid}); two at once would skew each other's results. Wait for it or stop it.`);
      } catch (err) {
        if (err instanceof CliError) throw err; // the other process is alive
      }
    }
  } catch (err) {
    if (err instanceof CliError) throw err; // no lock file: free
  }
  writeFileSync(file, String(process.pid));
  return { [Symbol.dispose]: () => rmSync(file, { force: true }) };
}

function via(v: unknown): "process" | "app" {
  const s = String(v ?? "process").toLowerCase();
  if (s === "process" || s === "app") return s;
  throw new UsageError(`--via must be process or app, not ${JSON.stringify(v)}`);
}

export function loadOptions(values: Record<string, unknown>): LoadOptions {
  return {
    services: resolveServices(splitList(values.services as string[]), discoverServices()),
    tests: resolveTests(splitList(values.tests as string[])),
    seconds: positiveInt("seconds", values.seconds, 3600),
    concurrency: positiveInt("concurrency", values.concurrency, 1000),
    cpuN: positiveInt("cpu-n", values["cpu-n"], 1000000),
    via: via(values.via),
  };
}

// plan lists every (service, test) run, one test at a time in every
// service, so each test's results come in together and compare early.
// addrs are the services' process addresses, by name; without one, a
// service is reached through the app port.
export function plan(opts: LoadOptions, addrs: Record<string, string> = {}): { service: Service; test: LoadTest; url: string }[] {
  return opts.tests.flatMap((test) =>
    opts.services.map((service) => {
      const addr = addrs[service.name];
      return { service, test, url: addr ? processUrl(service, addr, test.path(opts)) : directUrl(service, test.path(opts)) };
    }),
  );
}

const num = (n: number, digits = 2): string => (Number.isFinite(n) ? n.toFixed(digits) : "?");
const COLS = ["lang", "test", "req/s", "min", "avg", "p50", "p75", "p90", "p95", "p99", "max", "fail", "mem"];
const WIDTHS = [8, 15, 9, 7, 7, 7, 7, 7, 7, 7, 8, 5, 8];
const line = (cells: string[]): string =>
  cells.map((c, i) => (i < 2 ? c.padEnd(WIDTHS[i]!) : c.padStart(WIDTHS[i]!))).join(" ");

export function formatRow(r: LoadRow): string {
  const l = r.latencyMs;
  return line([
    r.service.replace(/^users-/, ""), r.test, num(r.rps, 0), num(l.min), num(l.avg), num(l.p50), num(l.p75),
    num(l.p90), num(l.p95), num(l.p99), num(l.max), String(r.failed),
    r.rssMb === null ? "?" : `${r.rssMb} MB`,
  ]);
}

export const load: Command = {
  id: "load",
  summary: "Load-test the benchmark endpoints (oha), one test at a time in every service",
  effect: "read-only",
  usage: "bm load [--services <list>] [--tests <list>] [--seconds <n>] [--json] [--out <file>]",
  flags: {
    services: { type: "string", short: "s", multiple: true, description: "Services to test, by folder or name (comma list or repeated). Default: all" },
    tests: { type: "string", short: "t", multiple: true, description: `Tests or groups to run (${loadTests.map((t) => t.id).join(", ")}; groups: ${testGroups.join(", ")}). Default: all` },
    seconds: { type: "string", default: "30", description: "Length of each test" },
    concurrency: { type: "string", short: "c", default: "10", description: "Concurrent keep-alive connections" },
    "cpu-n": { type: "string", default: "10000", description: "n for the cpu test" },
    json: { type: "boolean", description: "Print one JSON document on stdout instead of the table" },
    out: { type: "string", description: "Also write the JSON results to this file" },
    "dry-run": { type: "boolean", description: "Print the plan without running it" },
    via: { type: "string", default: "process", description: "process: send the load straight to each service's process; app: through the app port (localhost:4000), which forwards every request" },
    "no-save": { type: "boolean", description: "Do not store the results in results/bench.db (for quick checks)" },
  },
  examples: [
    "bm load --tests sort,search",
    "bm load -s rust,go -t cpu --seconds 10",
    "bm load --json --out results/$(date +%F).json",
  ],
  menu: { label: "Run benchmarks", needsApp: true },
  async prompt(values) {
    const all = discoverServices();
    // Answers so far, so going back shows them again.
    let svcPick: string[] | undefined;
    let testPick: string[] | undefined;
    await steps([
      async () => {
        const picked = (svcPick = await multiselect("Services", all.map((s) => ({ label: s.id, hint: s.runtime ? `${s.lang} (${s.runtime})` : s.lang, value: s.id })), svcPick ?? true));
        // Everything selected is the default, so the shown command stays short.
        values.services = picked.length === all.length ? [] : [picked.join(",")];
      },
      async () => {
        const picked = (testPick = await multiselect("Tests", loadTests.map((t) => ({ label: t.id, hint: t.summary, value: t.id })), testPick ?? false));
        values.tests = picked.length === loadTests.length ? [] : [picked.join(",")];
      },
      async () => {
        values.seconds = await duration("Seconds per test", 30, secondsProblem);
      },
    ]);
  },
  async run(values) {
    const opts = loadOptions(values);
    let runs = plan(opts);
    const perRun = opts.seconds + 1;
    info(`${runs.length} runs: ${opts.services.length} services × ${opts.tests.length} tests, ${opts.seconds}s each, concurrency ${opts.concurrency} (~${Math.ceil((runs.length * perRun) / 60)} min)`);
    if (values["dry-run"]) {
      for (const r of runs) process.stdout.write(`${r.service.name} ${r.test.id} ${r.url}\n`);
      return 0;
    }

    await requireTools({
      ...(opts.tests.some((t) => t.loadgen) ? { go: "The CRUD write tests build bm's load client (cli/loadgen) with Go." } : {}),
    });
    await ensureOha(info);
    using _lock = takeLoadLock();
    for (const svc of opts.services) {
      if (!(await answers(svc))) throw new CliError(`${svc.id} is not answering. Start the app with \`bm up\` first.`);
    }
    if (opts.via === "process") {
      const addrs: Record<string, string> = {};
      for (const svc of opts.services) {
        const addr = await processAddr(svc);
        if (!addr) throw new CliError(`could not find the port ${svc.id}'s process listens on. Use --via app to go through the app port instead.`);
        addrs[svc.name] = addr;
      }
      runs = plan(opts, addrs);
      info(`straight to each service's process: ${opts.services.map((s) => `${s.id} ${addrs[s.name]}`).join(", ")}`);
    }

    const json = Boolean(values.json);
    const rows: LoadRow[] = [];
    // A step that fails (the service stops answering, the client gives up) is
    // reported and skipped; the other steps still run and are stored.
    const stepErrors: { service: string; test: string; error: string }[] = [];
    const lang = (s: Service) => s.name.replace(/^users-/, "");
    const live = new LiveStatus(runs.map((r) => ({ lang: lang(r.service), test: r.test.id })), opts.seconds, opts.concurrency);
    try {
      const progress = new Progress(runs.length, perRun);
      const tmp = mkdtempSync(join(tmpdir(), "bm-load-"));
      const loadgen = opts.tests.some((t) => t.loadgen) ? await loadgenBinary() : "";
      const runToken = Date.now().toString(36);
      // Bodies for oha's POST tests, written once.
      const bodyFiles: Record<string, string> = {};
      for (const t of opts.tests) {
        if (t.post && !bodyFiles[t.post]) writeFileSync((bodyFiles[t.post] = join(tmp, `${t.post}.json`)), bodies[t.post]());
      }
      // runLoadgen runs bm's client and reads its JSON; ids feed {id}.
      const runLoadgen = async (method: string, url: string, extra: string[]): Promise<LoadResult> => {
        const out = await run(loadgen, ["-method", method, "-url", url, "-c", String(opts.concurrency), "-t", String(opts.seconds), ...extra], { allowFail: true });
        if (out.code !== 0) throw new Error(out.stderr.trim() || `loadgen exited ${out.code}`);
        return JSON.parse(out.stdout) as LoadResult;
      };
      if (!json) process.stdout.write(`${line(COLS)}\n`);
      try {
        // Each service's CRUD state: 100 seeded users, shared by the CRUD
        // tests, and the users crud:create made, which crud:delete deletes
        // (or the cleanup after the last test).
        interface Crud { seeds: number[]; seedFile: string; createdFile: string; created: boolean }
        const crud = new Map<Service, Crud>();
        const crudOf = async (svc: Service): Promise<Crud> => {
          let c = crud.get(svc);
          if (!c) {
            const seeds = await seedUsers(svc);
            const seedFile = join(tmp, `seeds-${svc.name}.txt`);
            writeFileSync(seedFile, seeds.slice(0, opts.concurrency).join("\n"));
            c = { seeds, seedFile, createdFile: join(tmp, `created-${svc.name}.txt`), created: false };
            crud.set(svc, c);
          }
          return c;
        };
        const createTest = loadTests.find((t) => t.id === "crud:create")!;
        const createArgs = (c: Crud) => ["-body", createTest.loadgen!.body!.replace("{run}", runToken), "-ids-out", c.createdFile];
        for (const [i, r] of runs.entries()) {
          const svc = r.service;
          const next = runs[i + 1];
          let result: LoadResult | undefined;
          try {
            const c = r.test.crud ? await crudOf(svc) : undefined;
            // oha sends one URL, so {id} is the first seeded user; bm's client
            // fills {id} in per request from its id file.
            const url = r.test.loadgen ? r.url : r.url.replace("{id}", String(c?.seeds[0] ?? ""));
            if (c && r.test.id === "crud:delete" && !c.created) {
              // Nothing to delete yet: create the users first, unmeasured.
              info(`${svc.id}: creating users for crud:delete first (not measured)`);
              await runLoadgen("POST", directUrl(svc, createTest.path(opts)), createArgs(c));
              c.created = true;
            }
            progress.start(`${svc.id} ${r.test.id}`, next && `${next.service.id} ${next.test.id}`);
            live.start(i);
            if (r.test.loadgen && c) {
              const { method, body } = r.test.loadgen;
              if (r.test.id === "crud:create") {
                result = await runLoadgen(method, url, createArgs(c));
                c.created = true;
              } else if (r.test.id === "crud:delete") {
                result = await runLoadgen(method, url, ["-ids", c.createdFile, "-each"]);
                c.created = false;
              } else {
                result = await runLoadgen(method, url, ["-ids", c.seedFile, ...(body ? ["-body", body] : [])]);
              }
            } else {
              const post = r.test.post ? bodyFiles[r.test.post] : undefined;
              await run("oha", warmupArgs({ requests: WARMUP_REQUESTS, concurrency: opts.concurrency, url, post }), { allowFail: true });
              const oha = await run("oha", ohaArgs({ seconds: opts.seconds, concurrency: opts.concurrency, url, post }), { allowFail: true });
              result = parseOha(oha.stdout || oha.stderr);
            }
          } catch (err) {
            const error = (err as Error).message;
            stepErrors.push({ service: svc.name, test: r.test.id, error });
            live.fail(i, error);
          } finally {
            progress.finish();
          }
          if (!result) {
            info(`${svc.id} ${r.test.id} failed: ${stepErrors.at(-1)?.error}`);
            continue;
          }
          const row = { service: svc.name, test: r.test.id, ...result, rssMb: (await rssMb(svc)) ?? null };
          rows.push(row);
          live.finish(i, { rps: row.rps, p50: row.latencyMs.p50, p99: row.latencyMs.p99, failed: row.failed, rssMb: row.rssMb });
          if (!json) process.stdout.write(`${formatRow(row)}\n`);
        }
        // crud:update renamed ten seeds; the names do not matter, only the count.
        for (const [svc, c] of crud) {
          if (c.created) await runLoadgen("DELETE", directUrl(svc, "users/{id}"), ["-ids", c.createdFile, "-each"]);
        }
      } finally {
        progress.stop();
        rmSync(tmp, { recursive: true, force: true });
      }

      const doc = {
        ok: rows.every((r) => r.failed === 0) && stepErrors.length === 0,
        measuredAt: new Date().toISOString(),
        config: { seconds: opts.seconds, concurrency: opts.concurrency, cpuN: opts.cpuN, via: opts.via },
        results: rows,
        errors: stepErrors,
      };
      if (json) process.stdout.write(`${JSON.stringify(doc, null, 2)}\n`);
      let runId: number | undefined;
      if (!values["no-save"] && rows.length > 0) {
        const git = await gitState();
        const id = (runId = saveRun(
          { measuredAt: doc.measuredAt, ...git, seconds: opts.seconds, concurrency: opts.concurrency, cpuN: opts.cpuN, machine: machine(), route: opts.via },
          rows.map((r) => ({ ...r, lang: r.service.replace(/^users-/, ""), impl: implFor(r.test, r.service.replace(/^users-/, "")) })),
        ));
        info(`saved as run ${id} in ${relative(process.cwd(), dbPath) || dbPath}`);
      }
      live.end({ runId });
      if (values.out) {
        const out = resolve(String(values.out));
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, `${JSON.stringify(doc, null, 2)}\n`);
        info(`results written to ${out}`);
      }
      if (stepErrors.length > 0) {
        info(`${stepErrors.length} step${stepErrors.length === 1 ? "" : "s"} failed and ${stepErrors.length === 1 ? "was" : "were"} not stored: ${stepErrors.map((e) => `${e.service.replace(/^users-/, "")} ${e.test}`).join(", ")}`);
        return 1;
      }
      if (!doc.ok) {
        info("some requests failed; see the fail column");
        return 1;
      }
      return 0;
    } catch (err) {
      live.end({ error: (err as Error).message });
      throw err;
    }
  },
};
