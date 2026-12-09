"use client";

import { Check, Circle, Loader2, Square, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription, CardAction } from "@/components/ui/card";
import { LangName } from "@/components/lang-dot";
import { fmt } from "@/lib/catalog";
import { useNow, type LiveState } from "@/lib/use-status";
import { cn } from "cn";

const clock = (secs: number) => {
  const s = Math.max(0, Math.round(secs));
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}s`;
};

// LivePanel follows a load test step by step: overall progress and time
// left, the step running, and each finished step's result as it lands.
export function LivePanel({ live, onDismiss }: { live: LiveState; onDismiss: () => void }) {
  const running = live.status === "running";
  const now = useNow(running);
  const perStep = live.seconds + 1; // ab's run plus the warm-up
  const done = live.steps.filter((s) => s.status === "done" || s.status === "failed").length;
  const current = live.steps.find((s) => s.status === "running");
  const elapsed = current?.startedAt ? (now - Date.parse(current.startedAt)) / 1000 : 0;
  const fraction = (done + (current ? Math.min(1, elapsed / perStep) : 0)) / live.steps.length;
  const left = (live.steps.length - done - (current ? 1 : 0)) * perStep + (current ? Math.max(0, perStep - elapsed) : 0);
  const total = running ? (now - Date.parse(live.startedAt)) / 1000 : (Date.parse(live.finishedAt ?? live.startedAt) - Date.parse(live.startedAt)) / 1000;

  const stop = async () => {
    await fetch("/api/run/stop", { method: "POST" });
  };

  return (
    <Card className={cn(running && "ring-1 ring-primary/40")}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          {running ? <Loader2 className="size-4 animate-spin" /> : live.status === "done" ? <Check className="size-4 text-emerald-400" /> : <X className="size-4 text-destructive" />}
          {running ? "Benchmark running" : live.status === "done" ? "Benchmark finished" : live.status === "stopped" ? "Benchmark stopped" : "Benchmark failed"}
        </CardTitle>
        <CardDescription>
          {live.steps.length} steps · {live.seconds} s each · concurrency {live.concurrency} · {clock(total)}
          {running ? ` elapsed · about ${clock(left)} left` : ""}
          {live.status === "done" && live.runId ? ` · saved as run ${live.runId}` : ""}
          {live.status === "stopped" ? " · nothing was saved" : ""}
        </CardDescription>
        <CardAction>
          {running ? (
            <Button size="sm" variant="outline" onClick={stop}>
              <Square className="size-3" />
              Stop
            </Button>
          ) : (
            <Button size="sm" variant="ghost" onClick={onDismiss}>
              Dismiss
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {live.error && <p className="text-destructive">{live.error}</p>}
        <div className="space-y-1.5">
          <div className="flex justify-between text-sm">
            <span>
              {current ? (
                <>
                  <span className="font-medium">
                    <LangName lang={current.lang} /> · {current.test}
                  </span>
                  <span className="text-muted-foreground">
                    {" "}
                    {clock(Math.min(elapsed, perStep))} / {clock(perStep)}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  {done} of {live.steps.length} done
                </span>
              )}
            </span>
            <span className="tabular-nums text-muted-foreground">
              {done}/{live.steps.length} · {Math.round((running ? fraction : done / live.steps.length) * 100)}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary transition-[width] duration-300" style={{ width: `${(running ? fraction : done / live.steps.length) * 100}%` }} />
          </div>
        </div>
        <ol className="grid gap-1 text-sm sm:grid-cols-2 lg:grid-cols-3">
          {live.steps.map((s, i) => (
            <li
              key={i}
              className={cn("flex items-center gap-2 rounded-md px-2 py-1.5", s.status === "running" && "bg-muted", s.status === "pending" && "text-muted-foreground")}
            >
              {s.status === "failed" ? (
                <X className="size-3.5 text-destructive" />
              ) : s.status === "done" ? (
                <Check className="size-3.5 text-emerald-400" />
              ) : s.status === "running" && running ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Circle className="size-3.5 opacity-40" />
              )}
              <LangName lang={s.lang} />
              <span className="truncate">{s.test}</span>
              <span className="ml-auto tabular-nums">
                {s.status === "failed" ? (
                  <span className="text-destructive" title={s.error}>
                    failed
                  </span>
                ) : s.status === "done" ? (
                  <>
                    {fmt(s.rps, "rps")} <span className="text-muted-foreground">req/s</span>
                    {s.failed ? <span className="text-destructive"> · {s.failed} failed</span> : null}
                  </>
                ) : (
                  ""
                )}
              </span>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
