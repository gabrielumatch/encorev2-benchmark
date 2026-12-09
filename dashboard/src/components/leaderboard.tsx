"use client";

import { GROUPS, LANGS, LANG_LABEL, METRICS, TEST_SUMMARY, fmt, type Metric } from "@/lib/catalog";
import type { Result } from "@/lib/data";
import { score, value } from "@/lib/latest";
import { cn } from "cn";

// A heat table: one row per test, one column per language. The tint is the
// share of the best result in that row (one hue, light to dark); the number
// is always printed, so the color is never the only cue.
export function Leaderboard({
  latest,
  metric,
  selected,
  onSelect,
}: {
  latest: Map<string, Result>;
  metric: Metric;
  selected: string;
  onSelect: (test: string) => void;
}) {
  const m = METRICS.find((x) => x.id === metric)!;
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed border-separate border-spacing-0.5 text-sm">
        <thead>
          <tr className="text-muted-foreground">
            <th className="w-64 px-2 py-1.5 text-left font-medium">test</th>
            {LANGS.map((l) => (
              <th key={l} className="px-2 py-1.5 text-right font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <span className="size-2 rounded-full" style={{ background: `var(--lang-${l})` }} aria-hidden />
                  {LANG_LABEL[l]}
                </span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {GROUPS.flatMap((g) => [
            <tr key={g.label}>
              <td colSpan={LANGS.length + 1} className="px-2 pt-4 pb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                {g.label}
              </td>
            </tr>,
            ...g.tests.map((t) => {
            const vals = LANGS.map((l) => value(latest.get(`${t}\0${l}`), metric));
            const present = vals.filter((v): v is number => v !== null && v > 0);
            const best = present.length ? (m.higherIsBetter ? Math.max(...present) : Math.min(...present)) : null;
            return (
              <tr
                key={t}
                onClick={() => onSelect(t)}
                className={cn("cursor-pointer", selected === t ? "[&>td:first-child]:bg-muted [&>td:first-child]:rounded-md" : "[&>td:first-child]:hover:bg-muted/50")}
              >
                <td className="px-2 py-1.5 align-top">
                  <div className="font-medium">{t}</div>
                  <div className="text-xs text-muted-foreground">{TEST_SUMMARY[t]}</div>
                </td>
                {LANGS.map((l, i) => {
                  const r = latest.get(`${t}\0${l}`);
                  const s = score(vals[i] ?? null, best, m.higherIsBetter);
                  const alpha = s === null ? 0 : 0.08 + 0.82 * s;
                  return (
                    <td
                      key={l}
                      title={r ? `${LANG_LABEL[l]} · ${t} · ${r.impl}\n${fmt(vals[i], metric)} ${m.unit} · ${r.measuredAt.slice(0, 16).replace("T", " ")} UTC` : "no 30 s run"}
                      className={cn("rounded-md px-2 py-1.5 text-right tabular-nums", alpha > 0.55 ? "text-white" : "text-foreground")}
                      style={{ background: s === null ? undefined : `rgb(var(--heat) / ${alpha.toFixed(2)})` }}
                    >
                      <div className="flex items-center justify-end gap-1.5 font-medium">
                        {r?.live && <span className="size-1.5 animate-pulse rounded-full bg-emerald-400" title="from the run in progress" />}
                        {fmt(vals[i], metric)}
                      </div>
                      <div className={cn("text-xs", alpha > 0.55 ? "text-white/80" : "text-muted-foreground")}>
                        {s === null ? "" : s === 1 ? "best" : s < 0.01 ? "<1%" : `${Math.round(s * 100)}%`}
                      </div>
                      {r && r.impl !== "hand" && !r.impl.startsWith("stdlib") && (
                        <div className={cn("truncate text-[11px]", alpha > 0.55 ? "text-white/70" : "text-muted-foreground")}>{r.impl}</div>
                      )}
                    </td>
                  );
                })}
              </tr>
            );
          }),
          ])}
        </tbody>
      </table>
    </div>
  );
}
