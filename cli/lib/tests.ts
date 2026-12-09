import { UsageError } from "./errors.ts";

export interface LoadTest {
  id: string;
  summary: string;
  path: (opts: { cpuN: number }) => string;
}

// The benchmark endpoints every service implements, in run order.
export const loadTests: LoadTest[] = [
  { id: "ping", summary: "HTTP overhead: {\"ok\":true}", path: () => "ping" },
  { id: "json", summary: "serialize 1000 objects", path: () => "json" },
  { id: "cpu", summary: "count primes by trial division", path: (o) => `cpu?n=${o.cpuN}` },
  { id: "sort:merge", summary: "hand-written merge sort, 10k numbers", path: () => "sort?algo=merge" },
  { id: "sort:builtin", summary: "standard library sort, 10k numbers", path: () => "sort?algo=builtin" },
  { id: "search:linear", summary: "linear scan, 100 lookups in 10k", path: () => "search?algo=linear" },
  { id: "search:binary", summary: "binary search, 10k lookups in 100k", path: () => "search?algo=binary" },
  { id: "search:hash", summary: "standard hash set, 10k lookups in 100k", path: () => "search?algo=hash" },
  { id: "image:resize", summary: "bilinear resize 320×240 → 200×150, by hand", path: () => "image?op=resize" },
  { id: "image:blur", summary: "3×3 box blur of 320×240 RGB, by hand", path: () => "image?op=blur" },
];

// resolveTests turns names into tests. A group name, such as "sort", selects
// every test in it. No names means all of them.
export function resolveTests(names: string[], all = loadTests): LoadTest[] {
  if (names.length === 0) return all;
  const picked: LoadTest[] = [];
  for (const raw of names) {
    const name = raw.toLowerCase();
    const matches = all.filter((t) => t.id === name || t.id.startsWith(`${name}:`));
    if (matches.length === 0) {
      throw new UsageError(`unknown test "${raw}". Valid: ${all.map((t) => t.id).join(", ")}, or a group (sort, search, image)`);
    }
    for (const t of matches) if (!picked.includes(t)) picked.push(t);
  }
  // Keep the catalog order, whatever order the names came in.
  return all.filter((t) => picked.includes(t));
}
