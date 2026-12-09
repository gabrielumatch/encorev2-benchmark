// The load client for every test but the CRUD writes: oha, which speaks
// HTTP/1.1 with keep-alive to any server. ApacheBench, used before, speaks
// HTTP/1.0, and Bun closes an HTTP/1.0 connection after each response, so
// sent straight to Bun's process every ab request paid for a new connection.

export interface Latency {
  min: number;
  avg: number;
  p50: number;
  p75: number;
  p90: number;
  p95: number;
  p99: number;
  max: number;
}

export interface LoadResult {
  requests: number;
  rps: number;
  failed: number;
  latencyMs: Latency;
}

// ohaArgs runs for a time limit, in JSON, without the live screen. With
// post, every request POSTs that file as JSON.
export function ohaArgs(opts: { seconds: number; concurrency: number; url: string; post?: string }): string[] {
  const post = opts.post ? ["-m", "POST", "-D", opts.post, "-T", "application/json"] : [];
  return ["-z", `${opts.seconds}s`, "-c", String(opts.concurrency), "--no-tui", "--output-format", "json", ...post, opts.url];
}

// warmupArgs sends a fixed number of the same requests first.
export function warmupArgs(opts: { requests: number; concurrency: number; url: string; post?: string }): string[] {
  const post = opts.post ? ["-m", "POST", "-D", opts.post, "-T", "application/json"] : [];
  return ["-n", String(opts.requests), "-c", String(opts.concurrency), "--no-tui", "--output-format", "quiet", ...post, opts.url];
}

interface OhaJson {
  summary: { total: number; slowest: number | null; fastest: number | null; average: number | null; requestsPerSec: number };
  latencyPercentiles: Record<string, number | null>;
  statusCodeDistribution: Record<string, number>;
  errorDistribution: Record<string, number>;
}

// The requests still in flight when the time is up are cut off; they are
// not failures of the service.
const CUT_OFF = "aborted due to deadline";

// parseOha reads oha's JSON report (times in seconds) into requests/s and
// latencies in ms. Responses other than 2xx and connection errors are
// failures.
export function parseOha(stdout: string): LoadResult {
  let d: OhaJson;
  try {
    d = JSON.parse(stdout) as OhaJson;
  } catch {
    throw new Error(`oha did not report: ${stdout.trim().slice(0, 300) || "no output"}`);
  }
  const statuses = Object.entries(d.statusCodeDistribution ?? {});
  const answered = statuses.reduce((n, [, c]) => n + c, 0);
  const errors = Object.entries(d.errorDistribution ?? {}).filter(([e]) => e !== CUT_OFF);
  if (answered === 0) throw new Error(`no responses${errors.length ? `: ${errors.map(([e, c]) => `${e} (${c})`).join(", ")}` : ""}`);
  const failed = statuses.filter(([s]) => !s.startsWith("2")).reduce((n, [, c]) => n + c, 0) + errors.reduce((n, [, c]) => n + c, 0);
  const ms = (s: number | null | undefined) => (typeof s === "number" ? s * 1000 : Number.NaN);
  const p = d.latencyPercentiles;
  return {
    requests: answered,
    rps: d.summary.requestsPerSec,
    failed,
    latencyMs: {
      min: ms(d.summary.fastest),
      avg: ms(d.summary.average),
      p50: ms(p.p50),
      p75: ms(p.p75),
      p90: ms(p.p90),
      p95: ms(p.p95),
      p99: ms(p.p99),
      max: ms(d.summary.slowest),
    },
  };
}
