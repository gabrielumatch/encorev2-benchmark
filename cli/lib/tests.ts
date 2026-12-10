import { UsageError } from "./errors.ts";

// How a test sends its requests. Most are the same request over and over,
// sent by oha. oha cannot vary the body per request, so the CRUD writes use
// bm's own client (cli/loadgen), with the same connections and timing.
export interface LoadTest {
  id: string;
  summary: string;
  // The path under the service, as shown by --dry-run; "{id}" is a seeded user.
  path: (opts: { cpuN: number }) => string;
  // oha: POST this body (built by bodies.ts) instead of a GET.
  post?: "parse";
  // loadgen: the method and body template (see cli/loadgen/main.go).
  loadgen?: { method: string; body?: string };
  // Needs the 100 seeded users (see crud.ts).
  crud?: boolean;
}

// The benchmark endpoints every service implements, in run order.
export const loadTests: LoadTest[] = [
  { id: "ping", summary: "HTTP overhead: {\"ok\":true}", path: () => "ping" },
  { id: "json", summary: "serialize 1000 objects", path: () => "json" },
  { id: "parse", summary: "decode and check a 106 KB JSON body (POST)", path: () => "parse", post: "parse" },
  { id: "cpu", summary: "count primes by trial division", path: (o) => `cpu?n=${o.cpuN}` },
  { id: "regex", summary: "find e-mails and timestamps in 100 KB of log text", path: () => "regex" },
  { id: "sort:merge", summary: "hand-written merge sort, 10k numbers", path: () => "sort?algo=merge" },
  { id: "sort:builtin", summary: "standard library sort, 10k numbers", path: () => "sort?algo=builtin" },
  { id: "search:linear", summary: "linear scan, 100 lookups in 10k", path: () => "search?algo=linear" },
  { id: "search:binary", summary: "binary search, 10k lookups in 100k", path: () => "search?algo=binary" },
  { id: "search:hash", summary: "standard hash set, 10k lookups in 100k", path: () => "search?algo=hash" },
  { id: "image:resize", summary: "resize 320×240 → 200×150 with the language's library", path: () => "image?op=resize" },
  { id: "image:blur", summary: "3×3 box blur of 320×240 RGB (by hand; numpy in Python)", path: () => "image?op=blur" },
  {
    id: "crud:create",
    summary: "create a user: bcrypt hash and INSERT (POST)",
    path: () => "users",
    loadgen: { method: "POST", body: '{"username":"bm_new_{run}_{n}","password":"benchpass1"}' },
    crud: true,
  },
  { id: "crud:read", summary: "read one user by id (SELECT)", path: () => "users/{id}", crud: true },
  { id: "crud:list", summary: "list the first 100 users (SELECT … LIMIT 100)", path: () => "users", crud: true },
  {
    id: "crud:update",
    summary: "rename a user, no password (UPDATE, PATCH)",
    path: () => "users/{id}",
    loadgen: { method: "PATCH", body: '{"username":"bm_upd_{id}_{flip}"}' },
    crud: true,
  },
  {
    id: "crud:delete",
    summary: "delete the users crud:create made (DELETE)",
    path: () => "users/{id}",
    loadgen: { method: "DELETE" },
    crud: true,
  },
];

export const testGroups = [...new Set(loadTests.filter((t) => t.id.includes(":")).map((t) => t.id.split(":")[0]!))];

// resolveTests turns names into tests. A group name, such as "sort", selects
// every test in it. No names means all of them.
export function resolveTests(names: string[], all = loadTests): LoadTest[] {
  if (names.length === 0) return all;
  const picked: LoadTest[] = [];
  for (const raw of names) {
    const name = raw.toLowerCase();
    const matches = all.filter((t) => t.id === name || t.id.startsWith(`${name}:`));
    if (matches.length === 0) {
      throw new UsageError(`unknown test "${raw}". Valid: ${all.map((t) => t.id).join(", ")}, or a group (${testGroups.join(", ")})`);
    }
    for (const t of matches) if (!picked.includes(t)) picked.push(t);
  }
  // Keep the catalog order, whatever order the names came in.
  return all.filter((t) => picked.includes(t));
}
