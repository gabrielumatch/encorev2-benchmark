"use client";

import { useMemo, useState } from "react";
import {
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LANGS, LANG_LABEL, TESTS, fmt } from "@/lib/catalog";
import type { Result } from "@/lib/data";

const ms = (v: number | null) => fmt(v, "p50");

const columns: ColumnDef<Result>[] = [
  { accessorKey: "measuredAt", header: "measured (UTC)", cell: ({ getValue }) => String(getValue()).slice(0, 16).replace("T", " ") },
  { accessorKey: "runId", header: "run" },
  { accessorKey: "seconds", header: "s" },
  { accessorKey: "test", header: "test" },
  {
    accessorKey: "lang",
    header: "lang",
    cell: ({ getValue }) => {
      const l = String(getValue());
      return (
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2 rounded-full" style={{ background: `var(--lang-${l})` }} aria-hidden />
          {LANG_LABEL[l] ?? l}
        </span>
      );
    },
  },
  { accessorKey: "impl", header: "impl" },
  { accessorKey: "rps", header: "req/s", cell: ({ getValue }) => fmt(getValue() as number, "rps"), meta: { num: true } },
  { accessorKey: "p50", header: "p50 ms", cell: ({ getValue }) => ms(getValue() as number | null), meta: { num: true } },
  { accessorKey: "p95", header: "p95 ms", cell: ({ getValue }) => ms(getValue() as number | null), meta: { num: true } },
  { accessorKey: "p99", header: "p99 ms", cell: ({ getValue }) => ms(getValue() as number | null), meta: { num: true } },
  { accessorKey: "max", header: "max ms", cell: ({ getValue }) => ms(getValue() as number | null), meta: { num: true } },
  { accessorKey: "rssMb", header: "mem MB", cell: ({ getValue }) => fmt(getValue() as number | null, "rssMb"), meta: { num: true } },
  { accessorKey: "failed", header: "fail", meta: { num: true } },
  { accessorKey: "gitSha", header: "commit", cell: ({ getValue }) => (getValue() as string | null) ?? "—" },
];

// Every stored result, sortable by any column, filtered by language, test and
// run length.
export function ResultsTable({ results }: { results: Result[] }) {
  const [sorting, setSorting] = useState<SortingState>([{ id: "measuredAt", desc: true }]);
  const [langs, setLangs] = useState<Set<string>>(new Set(LANGS));
  const [test, setTest] = useState("all");
  const [onlyFull, setOnlyFull] = useState(true);

  const data = useMemo(
    () => results.filter((r) => langs.has(r.lang) && (test === "all" || r.test === test) && (!onlyFull || r.seconds >= 30)),
    [results, langs, test, onlyFull],
  );
  const table = useReactTable({
    data,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  const toggle = (l: string) =>
    setLangs((prev) => {
      const next = new Set(prev);
      if (next.has(l)) next.delete(l);
      else next.add(l);
      return next;
    });

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {LANGS.map((l) => (
          <Button key={l} size="sm" variant={langs.has(l) ? "secondary" : "ghost"} onClick={() => toggle(l)} aria-pressed={langs.has(l)}>
            <span className="size-2 rounded-full" style={{ background: `var(--lang-${l})`, opacity: langs.has(l) ? 1 : 0.3 }} aria-hidden />
            {LANG_LABEL[l]}
          </Button>
        ))}
        <select
          value={test}
          onChange={(e) => setTest(e.target.value)}
          className="h-7 rounded-md border bg-background px-2 text-sm"
          aria-label="test"
        >
          <option value="all">all tests</option>
          {TESTS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <Button size="sm" variant={onlyFull ? "secondary" : "ghost"} onClick={() => setOnlyFull((v) => !v)} aria-pressed={onlyFull}>
          30 s runs only
        </Button>
        <span className="ml-auto text-sm text-muted-foreground">{data.length} results</span>
      </div>
      <div className="rounded-lg border">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((hg) => (
              <TableRow key={hg.id}>
                {hg.headers.map((h) => {
                  const num = (h.column.columnDef.meta as { num?: boolean } | undefined)?.num;
                  const dir = h.column.getIsSorted();
                  return (
                    <TableHead key={h.id} className={num ? "text-right" : undefined}>
                      <button
                        type="button"
                        onClick={h.column.getToggleSortingHandler()}
                        className="inline-flex items-center gap-1 hover:text-foreground"
                      >
                        {flexRender(h.column.columnDef.header, h.getContext())}
                        {dir === "asc" ? <ArrowUp className="size-3" /> : dir === "desc" ? <ArrowDown className="size-3" /> : <ArrowUpDown className="size-3 opacity-40" />}
                      </button>
                    </TableHead>
                  );
                })}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {table.getRowModel().rows.map((row) => (
              <TableRow key={row.id}>
                {row.getVisibleCells().map((cell) => {
                  const num = (cell.column.columnDef.meta as { num?: boolean } | undefined)?.num;
                  return (
                    <TableCell key={cell.id} className={num ? "text-right tabular-nums" : undefined}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </div>
  );
}
