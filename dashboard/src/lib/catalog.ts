// Fixed orders and colors. A language keeps its color everywhere, whatever is
// filtered or ranked (categorical slots 1–5 of the validated palette).
export const LANGS = ["go", "bun", "node", "python", "rust"] as const;
export type Lang = (typeof LANGS)[number];

export const LANG_LABEL: Record<string, string> = {
  go: "Go",
  bun: "Bun",
  node: "Node",
  python: "Python",
  rust: "Rust",
};

export const TESTS = [
  "ping",
  "json",
  "parse",
  "cpu",
  "regex",
  "sort:merge",
  "sort:builtin",
  "search:linear",
  "search:binary",
  "search:hash",
  "image:resize",
  "image:blur",
  "crud:create",
  "crud:read",
  "crud:list",
  "crud:update",
  "crud:delete",
] as const;

export const GROUPS: { label: string; tests: string[] }[] = [
  { label: "HTTP", tests: ["ping", "json", "parse"] },
  { label: "CPU", tests: ["cpu", "regex"] },
  { label: "Sort", tests: ["sort:merge", "sort:builtin"] },
  { label: "Search", tests: ["search:linear", "search:binary", "search:hash"] },
  { label: "Image", tests: ["image:resize", "image:blur"] },
  { label: "CRUD on Postgres", tests: ["crud:create", "crud:read", "crud:list", "crud:update", "crud:delete"] },
];

export const TEST_SUMMARY: Record<string, string> = {
  ping: "HTTP overhead: {\"ok\":true}",
  json: "serialize 1000 objects",
  parse: "decode and check a 106 KB JSON body (POST)",
  regex: "find e-mails and timestamps in 100 KB of log text",
  "crud:create": "create a user: bcrypt hash and INSERT",
  "crud:read": "read one user by id",
  "crud:list": "list the first 100 users",
  "crud:update": "rename a user (no password)",
  "crud:delete": "delete the users crud:create made",
  cpu: "count primes by trial division",
  "sort:merge": "hand-written merge sort, 10k numbers",
  "sort:builtin": "standard library sort, 10k numbers",
  "search:linear": "linear scan, 100 lookups in 10k",
  "search:binary": "binary search, 10k lookups in 100k",
  "search:hash": "standard hash set, 10k lookups in 100k",
  "image:resize": "resize 320×240 → 200×150, language's library",
  "image:blur": "3×3 box blur of 320×240 RGB (by hand; numpy in Python)",
};

export type Metric = "rps" | "p50" | "p99" | "rssMb";

export const METRICS: { id: Metric; label: string; unit: string; higherIsBetter: boolean }[] = [
  { id: "rps", label: "req/s", unit: "req/s", higherIsBetter: true },
  { id: "p50", label: "p50 latency", unit: "ms", higherIsBetter: false },
  { id: "p99", label: "p99 latency", unit: "ms", higherIsBetter: false },
  { id: "rssMb", label: "memory", unit: "MB", higherIsBetter: false },
];

export const fmt = (n: number | null | undefined, metric: Metric): string => {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  if (metric === "rps" || metric === "rssMb") return Math.round(n).toLocaleString("en-US");
  return n < 10 ? n.toFixed(2) : n.toFixed(1);
};
