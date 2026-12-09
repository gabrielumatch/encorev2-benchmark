import assert from "node:assert/strict";
import { test } from "node:test";
import { checks, compareVersions, runChecks, sdkPins, version, type Check } from "../lib/checks.ts";
import { commands } from "../commands/registry.ts";

const fake = (id: string, ok: boolean, needs?: string[]): Check => ({
  id, label: id, group: "g", severity: "error", needs, fix: [], probe: async () => ({ ok, detail: ok ? "fine" : "broken" }),
});

test("a check whose dependency failed is skipped, naming it", async () => {
  const results = await runChecks([fake("tool", false), fake("tool-version", true, ["tool"]), fake("other", true)]);
  const by = Object.fromEntries(results.map((r) => [r.check.id, r.outcome]));
  assert.equal(by.tool!.ok, false);
  assert.deepEqual(by["tool-version"], { ok: false, detail: "", skipped: "tool" });
  assert.equal(by.other!.ok, true);
});

test("a probe that throws becomes a failed check", async () => {
  const boom: Check = { ...fake("boom", true), probe: async () => { throw new Error("no such tool"); } };
  const [r] = await runChecks([boom]);
  assert.deepEqual(r!.outcome, { ok: false, detail: "no such tool" });
});

test("version and compareVersions", () => {
  assert.equal(version("encore v2.0.6+0358f51"), "2.0.6");
  assert.equal(version("go1.27.4"), "1.27.4");
  assert.equal(version("uv 0.13"), "0.13");
  assert.equal(version("command not found"), undefined);
  assert.ok(compareVersions("1.27.4", "1.27") > 0);
  assert.ok(compareVersions("23.5.9", "23.6.0") < 0);
  assert.equal(compareVersions("2.0.6", "2.0.6"), 0);
});

test("every language pins the same Encore SDK", () => {
  const pins = Object.values(sdkPins());
  assert.equal(pins.length, 5);
  assert.ok(pins.every((p) => p && p === pins[0]), JSON.stringify(sdkPins()));
});

test("check ids are unique, and every dependency exists", () => {
  const ids = checks.map((c) => c.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const c of checks) for (const d of c.needs ?? []) assert.ok(ids.includes(d), `${c.id} needs unknown ${d}`);
  assert.ok(checks.every((c) => c.fix.length > 0), "every check says how to fix it");
});

test("setup is the first command", () => {
  assert.equal(commands[0]!.id, "setup");
});
