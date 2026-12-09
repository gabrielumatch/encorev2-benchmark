"use client";

import { Bar, BarChart, CartesianGrid, Cell, LabelList, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartLegend, ChartLegendContent, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { LANGS, LANG_LABEL, METRICS, fmt, type Metric } from "@/lib/catalog";
import type { Result } from "@/lib/data";

const config = Object.fromEntries(LANGS.map((l) => [l, { label: LANG_LABEL[l], color: `var(--lang-${l})` }])) satisfies ChartConfig;

// The selected test: latest result per language as bars (best first), and the
// same metric over every run of that length as one line per language.
export function TestDetail({
  test,
  latest,
  results,
  seconds,
  metric,
}: {
  test: string;
  latest: Map<string, Result>;
  results: Result[];
  seconds: number;
  metric: Metric;
}) {
  const m = METRICS.find((x) => x.id === metric)!;
  const bars = LANGS.map((l) => latest.get(`${test}\0${l}`))
    .filter((r): r is Result => r !== undefined && r[metric] !== null)
    .map((r) => ({ lang: r.lang, label: LANG_LABEL[r.lang], impl: r.impl, value: r[metric] as number }))
    .sort((a, b) => (m.higherIsBetter ? b.value - a.value : a.value - b.value));

  // One point per run that measured this test, in time order.
  const runs = [...new Set(results.filter((r) => r.test === test && r.seconds === seconds).map((r) => r.measuredAt))].sort();
  const series = runs.map((at) => {
    const row: Record<string, number | string | null> = { at: at.slice(5, 16).replace("T", " ") };
    for (const l of LANGS) {
      const r = results.find((x) => x.test === test && x.seconds === seconds && x.measuredAt === at && x.lang === l);
      row[l] = r ? (r[metric] as number | null) : null;
    }
    return row;
  });
  const shown = LANGS.filter((l) => series.some((row) => row[l] !== null));

  if (bars.length === 0) return <p className="text-sm text-muted-foreground">No {seconds} s run of {test} yet.</p>;

  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <figure>
        <figcaption className="mb-2 text-sm text-muted-foreground">Latest {m.label} ({m.higherIsBetter ? "higher" : "lower"} is better)</figcaption>
        <ChartContainer config={config} className="aspect-auto h-64 w-full">
          <BarChart data={bars} layout="vertical" margin={{ left: 8, right: 96 }} barCategoryGap={6}>
            <CartesianGrid horizontal={false} />
            <XAxis type="number" dataKey="value" tickLine={false} axisLine={false} tickFormatter={(v: number) => fmt(v, metric)} />
            <YAxis type="category" dataKey="label" tickLine={false} axisLine={false} width={64} />
            <ChartTooltip
              cursor={false}
              content={
                <ChartTooltipContent
                  hideIndicator
                  formatter={(v, _n, item) => (
                    <span className="tabular-nums">
                      {fmt(Number(v), metric)} {m.unit} · {(item.payload as { impl: string }).impl}
                    </span>
                  )}
                />
              }
            />
            <Bar dataKey="value" radius={4} isAnimationActive={false}>
              {bars.map((b) => (
                <Cell key={b.lang} fill={`var(--lang-${b.lang})`} />
              ))}
              <LabelList
                dataKey="value"
                position="right"
                className="fill-foreground tabular-nums"
                formatter={(v: unknown) => `${fmt(Number(v), metric)} ${m.unit}`}
              />
            </Bar>
          </BarChart>
        </ChartContainer>
      </figure>
      <figure>
        <figcaption className="mb-2 text-sm text-muted-foreground">
          {m.label} over every {seconds} s run ({runs.length} run{runs.length === 1 ? "" : "s"})
        </figcaption>
        <ChartContainer config={config} className="aspect-auto h-64 w-full">
          <LineChart data={series} margin={{ left: 8, right: 16 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="at" tickLine={false} axisLine={false} minTickGap={24} />
            <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={(v: number) => fmt(v, metric)} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <ChartLegend content={<ChartLegendContent />} />
            {shown.map((l) => (
              <Line key={l} dataKey={l} stroke={`var(--color-${l})`} strokeWidth={2} dot={{ r: 4 }} connectNulls isAnimationActive={false} />
            ))}
          </LineChart>
        </ChartContainer>
      </figure>
    </div>
  );
}
