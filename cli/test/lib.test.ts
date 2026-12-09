import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { test } from "node:test";
import { ohaArgs, parseOha } from "../lib/oha.ts";
import { UsageError } from "../lib/errors.ts";
import { root } from "../lib/paths.ts";
import { discoverServices, resolveServices, splitList } from "../lib/services.ts";
import { loadTests, resolveTests } from "../lib/tests.ts";
import { firstDifference } from "../commands/parity/index.ts";
import { loadOptions, plan, positiveInt } from "../commands/load/index.ts";

const services = discoverServices();

test("discovers the five services, by folder", () => {
  assert.deepEqual(services.map((s) => s.id), ["bun", "go", "node", "python", "rust"]);
  assert.equal(services.find((s) => s.id === "go")?.name, "users-go");
});

test("splitList accepts comma lists and repeated flags", () => {
  assert.deepEqual(splitList(["go,rust", " bun ", ""]), ["go", "rust", "bun"]);
  assert.deepEqual(splitList(undefined), []);
});

test("resolveServices: folder or name, any case, no duplicates; empty means all", () => {
  assert.deepEqual(resolveServices(["GO", "users-go", "rust"], services).map((s) => s.id), ["go", "rust"]);
  assert.equal(resolveServices([], services).length, 5);
  assert.throws(() => resolveServices(["cobol"], services), UsageError);
});

test("resolveTests: ids and groups, in catalog order", () => {
  assert.deepEqual(resolveTests(["search:hash", "ping"]).map((t) => t.id), ["ping", "search:hash"]);
  assert.deepEqual(resolveTests(["sort"]).map((t) => t.id), ["sort:merge", "sort:builtin"]);
  assert.equal(resolveTests([]).length, loadTests.length);
  assert.throws(() => resolveTests(["fft"]), UsageError);
});

test("positiveInt rejects zero, negatives, fractions and text", () => {
  assert.equal(positiveInt("seconds", "30", 3600), 30);
  for (const bad of ["0", "-1", "1.5", "abc", "", "3601"]) {
    assert.throws(() => positiveInt("seconds", bad, 3600), UsageError, bad);
  }
});

test("plan runs one test at a time in every service, with the cpu n in the URL", () => {
  const opts = loadOptions({ services: ["rust,go"], tests: ["cpu", "ping"], seconds: "5", concurrency: "10", "cpu-n": "500" });
  assert.deepEqual(
    plan(opts).map((r) => `${r.service.id} ${r.test.id}`),
    ["rust ping", "go ping", "rust cpu", "go cpu"],
  );
  assert.match(plan(opts)[2]!.url, /\/users-rust\/users-rust\/cpu\?n=500$/);
});

test("ohaArgs runs for a time limit in JSON, POSTing a body file", () => {
  assert.deepEqual(ohaArgs({ seconds: 30, concurrency: 10, url: "http://x/" }),
    ["-z", "30s", "-c", "10", "--no-tui", "--output-format", "json", "http://x/"]);
  assert.deepEqual(ohaArgs({ seconds: 5, concurrency: 2, url: "http://x/", post: "/b.json" }).slice(6, 12),
    ["json", "-m", "POST", "-D", "/b.json", "-T"]);
});

const ohaReport = (status: Record<string, number>, errors: Record<string, number> = {}) =>
  JSON.stringify({
    summary: { total: 30, slowest: 0.01, fastest: 0.0001, average: 0.0005, requestsPerSec: 400.5 },
    latencyPercentiles: { p50: 0.0004, p75: 0.0006, p90: 0.0008, p95: 0.0009, p99: 0.002 },
    statusCodeDistribution: status,
    errorDistribution: errors,
  });

test("parseOha reads requests/s and latencies in ms; non-2xx and errors fail", () => {
  const r = parseOha(ohaReport({ "200": 1190, "500": 3 }, { "aborted due to deadline": 10, "connection reset": 2 }));
  assert.equal(r.requests, 1193);
  assert.equal(r.rps, 400.5);
  assert.equal(r.failed, 5);
  assert.equal(r.latencyMs.p50, 0.4);
  assert.equal(r.latencyMs.max, 10);
});

test("parseOha fails when nothing answered or oha did not report", () => {
  assert.throws(() => parseOha(ohaReport({}, { "connection refused": 9 })), /no responses: connection refused \(9\)/);
  assert.throws(() => parseOha("error: bad url"), /oha did not report: error: bad url/);
});

test("firstDifference names the first differing line", () => {
  assert.equal(firstDifference("a\nb", "a\nb"), undefined);
  assert.deepEqual(firstDifference("a\nb", "a\nc"), { line: 2, want: "b", got: "c" });
  assert.deepEqual(firstDifference("a", "a\nb"), { line: 2, want: "(missing)", got: "b" });
});

// Smoke tests of the real entry point: help exits 0, bad input exits 2, and
// nothing waits for input without a TTY.
const bm = (...args: string[]) =>
  spawnSync(join(root, "bm"), args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 15000 });

test("--help exits 0 for the CLI and every command", () => {
  assert.equal(bm("--help").status, 0);
  for (const id of ["services", "up", "status", "parity", "load", "down", "rerun", "history", "ui"]) {
    assert.equal(bm(id, "--help").status, 0, id);
    assert.equal(bm("help", id).status, 0, id);
  }
});

test("usage errors exit 2 before doing anything", () => {
  assert.equal(bm().status, 2);
  assert.equal(bm("nope").status, 2);
  assert.equal(bm("load", "--bogus").status, 2);
  assert.equal(bm("load", "-s", "cobol").status, 2);
  assert.equal(bm("load", "--seconds", "0").status, 2);
});

test("load --dry-run prints the plan on stdout and talks on stderr", () => {
  const r = bm("load", "-s", "go", "-t", "ping", "--dry-run");
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "users-go ping http://127.0.0.1:4000/users-go/users-go/ping\n");
  assert.match(r.stderr, /1 runs/);
});

import { listKey, Cancelled, type ListState } from "../lib/prompt.ts";
import { toArgv } from "../lib/command.ts";
import { load as loadCmd } from "../commands/load/index.ts";

test("listKey moves with wrap-around, toggles, selects all and confirms", () => {
  const s: ListState = { cursor: 0, selected: [false, false, false], multi: true, done: false };
  assert.equal(listKey(s, { name: "up" }).cursor, 2);
  assert.equal(listKey(s, { name: "down" }).cursor, 1);
  assert.deepEqual(listKey(s, { name: "space" }).selected, [true, false, false]);
  assert.deepEqual(listKey(s, { name: "a" }).selected, [true, true, true]);
  assert.deepEqual(listKey({ ...s, selected: [true, true, true] }, { name: "a" }).selected, [false, false, false]);
  // Nothing picked: enter takes the highlighted item.
  assert.deepEqual(listKey({ ...s, cursor: 2 }, { name: "return" }), { ...s, cursor: 2, selected: [false, false, true], done: true });
  assert.equal(listKey({ ...s, selected: [true, false, false] }, { name: "return" }).done, true);
  assert.throws(() => listKey(s, { name: "c", ctrl: true }), Cancelled);
  assert.throws(() => listKey(s, { name: "escape" }), Cancelled);
});

test("toArgv gives the flags for the values, skipping defaults", () => {
  assert.deepEqual(toArgv(loadCmd, { services: ["go,rust"], tests: [], seconds: "30", concurrency: "10", "cpu-n": "10000" }),
    ["load", "--services", "go,rust"]);
  assert.deepEqual(toArgv(loadCmd, { services: [], tests: ["sort"], seconds: "5", json: true }),
    ["load", "--tests", "sort", "--seconds", "5", "--json"]);
});

import { summary } from "../lib/history.ts";
import type { Latest } from "../lib/db.ts";

test("summary lists the latest req/s per language, fastest first", () => {
  const m = (lang: string, rps: number, at: string): Latest => ({ lang, test: "cpu", impl: "hand", rps, measuredAt: at, seconds: 30 });
  assert.equal(summary("cpu", []), "never run");
  assert.equal(summary("cpu", [m("go", 21835.4, "2026-12-08T10:00:00Z"), m("rust", 38496, "2026-12-09T10:00:00Z")]),
    "rust 38,496 · go 21,835 req/s (2026-12-09)");
});

import { Back } from "../lib/prompt.ts";

test("backspace goes back, except where it is turned off (the main menu)", () => {
  const s: ListState = { cursor: 0, selected: [true], multi: true, done: false, back: true };
  assert.throws(() => listKey(s, { name: "backspace" }), Back);
  assert.deepEqual(listKey({ ...s, back: false }, { name: "backspace" }), { ...s, back: false });
});

import { takeLoadLock } from "../commands/load/index.ts";
import { mkdtempSync, writeFileSync as writeFile, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join as joinPath } from "node:path";
import { CliError } from "../lib/errors.ts";

test("only one load at a time; a stale lock is taken over and released", () => {
  const file = joinPath(mkdtempSync(joinPath(tmpdir(), "bm-lock-")), "load.lock");
  // A live process (this test runner's parent) holds it: refused.
  writeFile(file, String(process.ppid));
  assert.throws(() => takeLoadLock(file), CliError);
  // A pid that no longer runs: taken over, then removed on dispose.
  writeFile(file, "999999");
  {
    using _ = takeLoadLock(file);
    assert.equal(existsSync(file), true);
  }
  assert.equal(existsSync(file), false);
});

import { saveRun, latest as latestRuns } from "../lib/db.ts";

test("the database stores runs and returns the latest 30 s result per test and language", () => {
  const path = joinPath(mkdtempSync(joinPath(tmpdir(), "bm-db-")), "bench.db");
  const lat = { min: 0.1, avg: 0.3, p50: 0.3, p75: 0.4, p90: 0.5, p95: 0.6, p99: 0.7, max: 2 };
  const row = (lang: string, rps: number) => ({ service: `users-${lang}`, lang, test: "ping", impl: "hand", requests: 100, rps, failed: 0, latencyMs: lat, rssMb: 50 });
  const meta = (at: string, seconds: number) => ({ measuredAt: at, gitSha: "abc", gitDirty: false, seconds, concurrency: 10, cpuN: 10000, machine: "test" });
  saveRun(meta("2026-12-09T10:00:00Z", 30), [row("go", 100), row("rust", 200)], path);
  saveRun(meta("2026-12-09T11:00:00Z", 30), [row("go", 150)], path);
  saveRun(meta("2026-12-09T12:00:00Z", 2), [row("go", 999)], path); // a smoke run: ignored
  const got = latestRuns(30, path).map((r) => `${r.lang} ${r.rps}`).sort();
  assert.deepEqual(got, ["go 150", "rust 200"]);
});
