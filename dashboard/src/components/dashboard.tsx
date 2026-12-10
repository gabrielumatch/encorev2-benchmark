"use client";

import { useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Leaderboard } from "@/components/leaderboard";
import { LangDot } from "@/components/lang-dot";
import { LivePanel } from "@/components/live-panel";
import { ResultsTable } from "@/components/results-table";
import { RunDialog } from "@/components/run-dialog";
import { RunsTable } from "@/components/runs-table";
import { TestDetail } from "@/components/test-detail";
import { LANGS, LANG_LABEL, METRICS, TESTS, TEST_SUMMARY, type Metric } from "@/lib/catalog";
import type { Result, Run } from "@/lib/data";
import { latestBy, withLive } from "@/lib/latest";
import { useStatus } from "@/lib/use-status";
import { useUrlState } from "@/lib/url-state";
import { isStatic } from "@/lib/static";
import { cn } from "cn";

function Segmented<T extends string | number>({ value, options, onChange, label }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="inline-flex rounded-lg bg-muted p-0.5" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={String(o.value)}
            type="button"
            onClick={() => onChange(o.value)}
            aria-pressed={o.value === value}
            className={cn(
              "rounded-md px-2.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground",
              o.value === value && "bg-background text-foreground shadow-sm",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Dashboard({ runs, results }: { runs: Run[]; results: Result[] }) {
  const lengths = [...new Set(runs.map((r) => r.seconds))].sort((a, b) => b - a);
  const url = useUrlState();
  const defaultLength = lengths.includes(30) ? 30 : (lengths[0] ?? 30);
  const lenParam = Number(url.get("length"));
  const seconds = lengths.includes(lenParam) ? lenParam : defaultLength;
  const setSeconds = (v: number) => url.set({ length: v === defaultLength ? undefined : String(v) });
  const metricParam = url.get("metric") as Metric | undefined;
  const metric: Metric = METRICS.some((m) => m.id === metricParam) ? metricParam! : "rps";
  const setMetric = (v: Metric) => url.set({ metric: v === "rps" ? undefined : v });
  const testParam = url.get("test");
  const test = testParam && (TESTS as readonly string[]).includes(testParam) ? testParam : "ping";
  const setTest = (v: string) => url.set({ test: v === "ping" ? undefined : v });
  const tabParam = url.get("tab");
  const tab = tabParam === "runs" || tabParam === "results" ? tabParam : "overview";
  const [dismissed, setDismissed] = useState<string | null>(null);
  const { status, refresh } = useStatus();
  const last = runs.at(-1);
  const live = status?.live && status.live.startedAt !== dismissed ? status.live : null;
  const latest = withLive(latestBy(results, seconds), status?.live, seconds);

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b bg-background/80 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-4 px-6">
          <span className="font-semibold tracking-tight">
            <span className="text-primary">✻</span> encorev2 benchmark
          </span>
          <span className="hidden text-xs text-muted-foreground md:inline">
            {runs.length} runs · {results.length} results{last?.machine ? ` · ${last.machine}` : ""}
          </span>
          <div className="ml-auto flex items-center gap-4">
            {isStatic ? (
              <Snapshot run={last} />
            ) : (
              <>
                <AppStatus app={status?.app ?? null} running={status?.running ?? false} loaded={status !== null} />
                <RunDialog app={status?.app ?? null} running={status?.running ?? false} onStarted={refresh} />
              </>
            )}
            <GitHubLink />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl space-y-6 px-6 py-6">
        {live && (live.status === "running" || !dismissed) && <LivePanel live={live} onDismiss={() => setDismissed(live.startedAt)} />}

        <Tabs value={tab} onValueChange={(v) => url.set({ tab: v === "overview" ? undefined : String(v) })}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList>
              <TabsTrigger value="overview">Overview</TabsTrigger>
              <TabsTrigger value="runs">Runs</TabsTrigger>
              <TabsTrigger value="results">All results</TabsTrigger>
            </TabsList>
            <div className="flex flex-wrap items-center gap-4">
              <Segmented label="run length" value={seconds} onChange={setSeconds} options={lengths.map((s) => ({ value: s, label: `${s} s` }))} />
              <Segmented label="metric" value={metric} onChange={setMetric} options={METRICS.map((m) => ({ value: m.id, label: m.label }))} />
            </div>
          </div>

          <TabsContent value="overview" className="mt-4 grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
            <Card>
              <CardHeader>
                <CardTitle>Leaderboard</CardTitle>
                <CardDescription>Latest {seconds} s result per test; the shade is the share of the best in the row. Click a test to chart it.</CardDescription>
              </CardHeader>
              <CardContent>
                <Leaderboard latest={latest} metric={metric} selected={test} onSelect={setTest} />
              </CardContent>
            </Card>
            <Card className="xl:sticky xl:top-20 xl:self-start">
              <CardHeader>
                <CardTitle>{test}</CardTitle>
                <CardDescription>{TEST_SUMMARY[test]}</CardDescription>
              </CardHeader>
              <CardContent>
                <TestDetail test={test} latest={latest} results={results} seconds={seconds} metric={metric} />
              </CardContent>
            </Card>
          </TabsContent>

          <TabsContent value="runs" className="mt-4">
            <RunsTable runs={runs} results={results} />
          </TabsContent>

          <TabsContent value="results" className="mt-4">
            <ResultsTable results={results} />
          </TabsContent>
        </Tabs>
      </main>
    </div>
  );
}

const REPO = "https://github.com/gabrielumatch/encorev2-benchmark";

// GitHubLink is the repository's mark in the header, as on most project sites.
function GitHubLink() {
  return (
    <a href={REPO} aria-label="Source on GitHub" title="Source on GitHub" className="text-muted-foreground transition-colors hover:text-foreground">
      <svg viewBox="0 0 16 16" width="20" height="20" fill="currentColor" aria-hidden="true">
        <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
      </svg>
    </a>
  );
}

// Snapshot says what the published page shows: the latest run it holds, and
// where to run the benchmark yourself.
function Snapshot({ run }: { run: Run | undefined }) {
  return (
    <span className="text-xs text-muted-foreground">
      {run ? `latest run ${run.id} · ${run.measuredAt.slice(0, 10)} · ` : ""}
      <a className="underline underline-offset-2 hover:text-foreground" href={REPO}>
        run it yourself
      </a>
    </span>
  );
}

function AppStatus({ app, running, loaded }: { app: Record<string, boolean> | null; running: boolean; loaded: boolean }) {
  if (!loaded) return null;
  if (running) return <span className="text-xs text-muted-foreground">load test running · services not probed</span>;
  const up = LANGS.filter((l) => app?.[l]);
  return (
    <span className="flex items-center gap-2 text-xs text-muted-foreground" title={LANGS.map((l) => `${LANG_LABEL[l]}: ${app?.[l] ? "up" : "down"}`).join("\n")}>
      {up.length === 0 ? "app down · run bm up" : up.length === LANGS.length ? "app up" : `${up.length}/${LANGS.length} up`}
      <span className="flex gap-1">
        {LANGS.map((l) => (
          <LangDot key={l} lang={l} dim={!app?.[l]} />
        ))}
      </span>
    </span>
  );
}
