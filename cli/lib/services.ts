import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { UsageError } from "./errors.ts";
import { languagesDir } from "./paths.ts";

export interface Service {
  // The folder under languages/, used as the short name: go, bun, ...
  id: string;
  // The Encore service name, which URLs and databases use: users-go, ...
  name: string;
  dir: string;
  lang: string;
  runtime?: string;
}

// The service every other one is compared against in `parity`.
export const referenceId = "go";

// discoverServices reads languages/*/encore.service.json, in folder order.
export function discoverServices(dir = languagesDir): Service[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(dir, e.name, "encore.service.json")))
    .map((e) => {
      const manifest = JSON.parse(readFileSync(join(dir, e.name, "encore.service.json"), "utf8"));
      return {
        id: e.name,
        name: manifest.name,
        dir: join(dir, e.name),
        lang: manifest.lang,
        runtime: manifest.runtime,
      };
    })
    .sort((a, b) => a.id.localeCompare(b.id));
}

// splitList accepts repeated flags and comma lists: ["go,rust", "bun"].
export function splitList(values: string[] | undefined): string[] {
  return (values ?? []).flatMap((v) => v.split(",")).map((v) => v.trim()).filter(Boolean);
}

// resolveServices turns names (go, users-go, GO) into services. No names
// means all of them. An unknown name is a usage error that lists the valid ones.
export function resolveServices(names: string[], all: Service[]): Service[] {
  if (names.length === 0) return all;
  const picked: Service[] = [];
  for (const raw of names) {
    const name = raw.toLowerCase();
    const svc = all.find((s) => s.id === name || s.name === name);
    if (!svc) {
      throw new UsageError(`unknown service "${raw}". Valid: ${all.map((s) => s.id).join(", ")}`);
    }
    if (!picked.includes(svc)) picked.push(svc);
  }
  return picked;
}
