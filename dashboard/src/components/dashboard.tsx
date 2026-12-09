"use client";

import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Leaderboard } from "@/components/leaderboard";
import { ResultsTable } from "@/components/results-table";
import { TestDetail } from "@/components/test-detail";
import { METRICS, TEST_SUMMARY, type Metric } from "@/lib/catalog";
import type { Result, Run } from "@/lib/data";
import { latestBy } from "@/lib/latest";

export function Dashboard({ runs, results }: { runs: Run[]; results: Result[] }) {
  const lengths = [...new Set(runs.map((r) => r.seconds))].sort((a, b) => b - a);
  const [seconds, setSeconds] = useState(lengths.includes(30) ? 30 : (lengths[0] ?? 30));
  const [metric, setMetric] = useState<Metric>("rps");
  const [test, setTest] = useState("ping");
  const latest = useMemo(() => latestBy(results, seconds), [results, seconds]);
  const last = runs.at(-1);

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">encorev2 benchmark</h1>
          <p className="text-sm text-muted-foreground">
            The same service in Go, Bun, Node, Python and Rust under Encore. {runs.length} runs, {results.length} results
            {last ? ` · last run ${last.measuredAt.slice(0, 16).replace("T", " ")} UTC${last.gitSha ? ` at ${last.gitSha}` : ""}` : ""}
            {last?.machine ? ` · ${last.machine}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">run length</span>
          {lengths.map((s) => (
            <Button key={s} size="sm" variant={s === seconds ? "secondary" : "ghost"} onClick={() => setSeconds(s)} aria-pressed={s === seconds}>
              {s} s
            </Button>
          ))}
          <span className="ml-2 text-sm text-muted-foreground">metric</span>
          {METRICS.map((m) => (
            <Button key={m.id} size="sm" variant={m.id === metric ? "secondary" : "ghost"} onClick={() => setMetric(m.id)} aria-pressed={m.id === metric}>
              {m.label}
            </Button>
          ))}
        </div>
      </header>

      <Card>
        <CardHeader>
          <CardTitle>Leaderboard</CardTitle>
          <CardDescription>
            Latest {seconds} s result of each test in each language; the shade is the share of the best in the row. Click a test for its
            charts.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Leaderboard latest={latest} metric={metric} selected={test} onSelect={setTest} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{test}</CardTitle>
          <CardDescription>{TEST_SUMMARY[test]}</CardDescription>
        </CardHeader>
        <CardContent>
          <TestDetail test={test} latest={latest} results={results} seconds={seconds} metric={metric} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>All results</CardTitle>
          <CardDescription>Every stored result; click a column to sort.</CardDescription>
        </CardHeader>
        <CardContent>
          <ResultsTable results={results} />
        </CardContent>
      </Card>
    </main>
  );
}
