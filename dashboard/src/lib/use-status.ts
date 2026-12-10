"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { isStatic } from "@/lib/static";

export interface LiveStep {
  lang: string;
  test: string;
  status: "pending" | "running" | "done" | "failed";
  error?: string;
  startedAt?: string;
  rps?: number;
  p50?: number;
  p99?: number;
  failed?: number;
  rssMb?: number | null;
}

export interface LiveState {
  pid: number;
  status: "running" | "done" | "failed" | "stopped";
  startedAt: string;
  finishedAt?: string;
  seconds: number;
  concurrency: number;
  steps: LiveStep[];
  runId?: number;
  error?: string;
}

export interface Status {
  live: LiveState | null;
  running: boolean;
  app: Record<string, boolean> | null;
}

// useStatus polls /api/status: every second while a load test runs, every
// 5 s otherwise. When a run finishes it refreshes the page's data, so the
// new results show without a reload. The static snapshot has no API, so it
// never polls and the status stays null.
export function useStatus(): { status: Status | null; refresh: () => void } {
  const [status, setStatus] = useState<Status | null>(null);
  const [tick, setTick] = useState(0);
  const router = useRouter();
  const wasRunning = useRef(false);

  useEffect(() => {
    if (isStatic) return;
    let stop = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const s = (await (await fetch("/api/status", { cache: "no-store" })).json()) as Status;
        if (stop) return;
        setStatus(s);
        if (wasRunning.current && !s.running) router.refresh();
        wasRunning.current = s.running;
        timer = setTimeout(poll, s.running ? 1000 : 5000);
      } catch {
        if (!stop) timer = setTimeout(poll, 5000);
      }
    };
    poll();
    return () => {
      stop = true;
      clearTimeout(timer);
    };
  }, [router, tick]);

  return { status, refresh: () => setTick((t) => t + 1) };
}

// useNow re-renders every interval while active, for elapsed times.
export function useNow(active: boolean, ms = 250): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [active, ms]);
  return now;
}
