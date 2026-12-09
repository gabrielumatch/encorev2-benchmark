"use client";

import { useState } from "react";
import { Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { LangDot } from "@/components/lang-dot";
import { GROUPS, LANGS, LANG_LABEL, TESTS, TEST_SUMMARY } from "@/lib/catalog";
import { cn } from "cn";
import { useUrlState } from "@/lib/url-state";

const DURATIONS = [10, 30, 60, 120];

// RunDialog picks languages, tests and a length, and starts `bm load`. Tests
// start unselected: most of the time you rerun one.
export function RunDialog({
  app,
  running,
  onStarted,
}: {
  app: Record<string, boolean> | null;
  running: boolean;
  onStarted: () => void;
}) {
  // Open on /run; the choices are its query, so the link says what to run.
  const url = useUrlState();
  const open = url.pathname === "/run";
  const setOpen = (o: boolean) => url.set(o ? {} : { langs: undefined, tests: undefined, seconds: undefined }, o ? "/run" : "/");
  const langs = new Set((url.list("langs") ?? [...LANGS]).filter((l) => (LANGS as readonly string[]).includes(l)));
  const setLangs = (f: (s: Set<string>) => Set<string>) => {
    const next = LANGS.filter((l) => f(langs).has(l));
    url.set({ langs: next.length === LANGS.length ? undefined : next.length === 0 ? "none" : next.join(",") });
  };
  const tests = new Set((url.list("tests") ?? []).filter((t) => (TESTS as readonly string[]).includes(t)));
  const setTests = (f: (s: Set<string>) => Set<string>) => {
    const next = TESTS.filter((t) => f(tests).has(t));
    url.set({ tests: next.length ? next.join(",") : undefined });
  };
  const secParam = Number(url.get("seconds"));
  const seconds = Number.isInteger(secParam) && secParam >= 1 && secParam <= 3600 ? secParam : 30;
  const setSeconds = (v: number) => url.set({ seconds: v === 30 ? undefined : String(v) });
  const durations = DURATIONS.includes(seconds) ? DURATIONS : [...DURATIONS, seconds].sort((a, b) => a - b);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const up = (l: string) => app?.[l] === true;
  const picked = [...langs].filter(up);
  const steps = picked.length * tests.size;
  const minutes = Math.ceil((steps * (seconds + 1)) / 60);
  const anyUp = app !== null && LANGS.some(up);

  const toggle = (set: Set<string>, v: string, on: boolean) => {
    const next = new Set(set);
    if (on) next.add(v);
    else next.delete(v);
    return next;
  };

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ langs: LANGS.filter((l) => langs.has(l) && up(l)), tests: [...tests], seconds }),
      });
      if (!res.ok) {
        setError(((await res.json()) as { error: string }).error);
        return;
      }
      setOpen(false);
      onStarted();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(o) => setOpen(o)}>
      <DialogTrigger
        render={
          <Button size="sm" disabled={running || !anyUp} title={running ? "a load test is running" : !anyUp ? "the app is down: run bm up" : undefined}>
            <Play className="size-3.5" />
            Run benchmark
          </Button>
        }
      />
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Run benchmark</DialogTitle>
          <DialogDescription>One test at a time, in every language before the next test, sent straight to each service's process with oha at concurrency 10. Results are stored in results/bench.db.</DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Languages</h3>
          <div className="flex flex-wrap gap-2">
            {LANGS.map((l) => (
              <label
                key={l}
                className={cn(
                  "flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5",
                  !up(l) && "cursor-not-allowed opacity-50",
                  langs.has(l) && up(l) && "border-ring/60 bg-muted",
                )}
              >
                <Checkbox checked={langs.has(l) && up(l)} disabled={!up(l)} onCheckedChange={(v) => setLangs((s) => toggle(s, l, v === true))} />
                <LangDot lang={l} />
                {LANG_LABEL[l]}
                {!up(l) && <span className="text-xs text-muted-foreground">down</span>}
              </label>
            ))}
          </div>
        </section>

        <section className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Tests</h3>
            {tests.size > 0 && (
              <button type="button" className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setTests(() => new Set())}>
                clear
              </button>
            )}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {GROUPS.map((g) => {
              const all = g.tests.every((t) => tests.has(t));
              return (
                <div key={g.label} className="rounded-md border p-2">
                  <label className="flex cursor-pointer items-center gap-2 pb-1 text-xs font-medium text-muted-foreground">
                    <Checkbox
                      checked={all}
                      indeterminate={!all && g.tests.some((t) => tests.has(t))}
                      onCheckedChange={(v) => setTests((s) => g.tests.reduce((acc, t) => toggle(acc, t, v === true), s))}
                    />
                    {g.label}
                  </label>
                  {g.tests.map((t) => (
                    <label key={t} className="flex cursor-pointer items-start gap-2 rounded px-1 py-1 hover:bg-muted/50">
                      <Checkbox className="mt-0.5" checked={tests.has(t)} onCheckedChange={(v) => setTests((s) => toggle(s, t, v === true))} />
                      <span>
                        <span className="font-medium">{t}</span>
                        <span className="block text-xs text-muted-foreground">{TEST_SUMMARY[t]}</span>
                      </span>
                    </label>
                  ))}
                </div>
              );
            })}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Seconds per test</h3>
          <div className="flex gap-2">
            {durations.map((d) => (
              <Button key={d} size="sm" variant={d === seconds ? "default" : "outline"} onClick={() => setSeconds(d)} aria-pressed={d === seconds}>
                {d} s
              </Button>
            ))}
          </div>
          {seconds !== 30 && <p className="text-xs text-muted-foreground">The leaderboard ranks 30 s runs by default; other lengths show under their own tab.</p>}
        </section>

        {error && <p className="rounded-md border border-destructive/50 bg-destructive/10 px-3 py-2 text-destructive">{error}</p>}

        <DialogFooter className="items-center sm:justify-between">
          <span className="text-muted-foreground">
            {steps === 0 ? "Pick at least one test." : `${steps} step${steps === 1 ? "" : "s"} · about ${minutes} min`}
          </span>
          <Button onClick={start} disabled={steps === 0 || busy}>
            <Play className="size-3.5" />
            Start
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
