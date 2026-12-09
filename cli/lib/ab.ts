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

export interface AbResult {
  requests: number;
  rps: number;
  failed: number;
  latencyMs: Latency;
}

// abArgs builds ApacheBench's arguments: keep-alive, a time limit (the huge
// -n only keeps ab from stopping on a request count first), and the CSV of
// percentiles, which keeps fractions of a millisecond.
// With post, ab POSTs that file as JSON on every request.
export function abArgs(opts: { seconds: number; concurrency: number; csvPath: string; url: string; post?: string }): string[] {
  const post = opts.post ? ["-p", opts.post, "-T", "application/json"] : [];
  return ["-k", "-q", "-t", String(opts.seconds), "-n", "100000000", "-c", String(opts.concurrency), "-e", opts.csvPath, ...post, opts.url];
}

const field = (out: string, re: RegExp): number | undefined => {
  const m = out.match(re);
  return m ? Number(m[1]) : undefined;
};

// parseAb reads ab's summary (stdout) and its -e CSV (one row per percentage
// served, 0-100, with the time in ms). ab's own percentile table rounds to
// whole milliseconds, so the CSV is used for every percentile.
export function parseAb(stdout: string, csv: string): AbResult {
  const pct = new Map<number, number>();
  for (const line of csv.split("\n").slice(1)) {
    const [p, ms] = line.split(",");
    if (p !== undefined && ms !== undefined && p.trim() !== "") pct.set(Number(p), Number(ms));
  }
  const at = (p: number): number => pct.get(p) ?? Number.NaN;
  const rps = field(stdout, /^Requests per second:\s+([\d.]+)/m);
  if (rps === undefined) {
    const reason = stdout.match(/^(Test aborted.*|apr_\S+.*)$/m)?.[1] ?? "no summary in ab's output";
    throw new Error(`ab did not finish: ${reason}`);
  }
  return {
    requests: field(stdout, /^Complete requests:\s+(\d+)/m) ?? 0,
    rps,
    failed: (field(stdout, /^Failed requests:\s+(\d+)/m) ?? 0) + (field(stdout, /^Non-2xx responses:\s+(\d+)/m) ?? 0),
    latencyMs: {
      min: at(0),
      avg: field(stdout, /^Time per request:\s+([\d.]+) \[ms\] \(mean\)$/m) ?? Number.NaN,
      p50: at(50),
      p75: at(75),
      p90: at(90),
      p95: at(95),
      p99: at(99),
      max: at(100),
    },
  };
}
