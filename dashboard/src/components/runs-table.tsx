"use client";

import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LangDot } from "@/components/lang-dot";
import { LANGS } from "@/lib/catalog";
import type { Result, Run } from "@/lib/data";

// RunsTable lists every stored run, newest first, with what it measured.
export function RunsTable({ runs, results }: { runs: Run[]; results: Result[] }) {
  const byRun = new Map<number, Result[]>();
  for (const r of results) byRun.set(r.runId, [...(byRun.get(r.runId) ?? []), r]);
  return (
    <div className="rounded-lg border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>run</TableHead>
            <TableHead>measured (UTC)</TableHead>
            <TableHead className="text-right">length</TableHead>
            <TableHead>languages</TableHead>
            <TableHead>tests</TableHead>
            <TableHead>commit</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {[...runs].reverse().map((run) => {
            const rs = byRun.get(run.id) ?? [];
            const langs = LANGS.filter((l) => rs.some((r) => r.lang === l));
            const tests = [...new Set(rs.map((r) => r.test))];
            return (
              <TableRow key={run.id}>
                <TableCell className="font-medium tabular-nums">#{run.id}</TableCell>
                <TableCell className="tabular-nums">{run.measuredAt.slice(0, 16).replace("T", " ")}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {run.seconds} s{run.seconds < 30 && <span className="text-muted-foreground"> · check</span>}
                </TableCell>
                <TableCell>
                  <span className="flex gap-1">
                    {langs.map((l) => (
                      <LangDot key={l} lang={l} />
                    ))}
                  </span>
                </TableCell>
                <TableCell className="max-w-md">
                  <span className="flex flex-wrap gap-1">
                    {tests.map((t) => (
                      <Badge key={t} variant="secondary" className="font-normal">
                        {t}
                      </Badge>
                    ))}
                  </span>
                </TableCell>
                <TableCell className="text-muted-foreground">
                  {run.gitSha ? (
                    <code>
                      {run.gitSha}
                      {run.gitDirty ? " +changes" : ""}
                    </code>
                  ) : run.importedFrom ? (
                    "imported"
                  ) : (
                    "—"
                  )}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}
