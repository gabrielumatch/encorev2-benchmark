import { Suspense } from "react";
import { connection } from "next/server";
import { Dashboard } from "@/components/dashboard";
import { loadData } from "@/lib/data";
import { isStatic } from "@/lib/static";

export default function Page() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted-foreground">Loading results…</p>}>
      <Results />
    </Suspense>
  );
}

// Read the database on every request (connection() keeps it out of the
// static build), so a new `bm load` run shows on the next reload. The
// GitHub Pages snapshot reads it once, at build time.
async function Results() {
  if (!isStatic) await connection();
  const { runs, results } = loadData();
  return <Dashboard runs={runs} results={results} />;
}
