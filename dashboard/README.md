# Benchmark dashboard

A Next.js + shadcn/ui view of `results/bench.db`, the SQLite file `bm load`
writes. It is not part of the Encore app: it reads the database read-only on
every request, so a new run shows on the next reload.

```sh
(cd dashboard && npm install)   # once
bm up                           # starts it with the app, on http://localhost:3100
bm ui                           # opens it in the browser
```

- **Leaderboard:** latest 30 s result per test and language (or another run
  length), shaded by its share of the best in the row; switch the metric
  between req/s, p50, p99 and memory.
- **Test detail:** click a test for its bars and its history over every run.
- **All results:** every stored result, sortable by any column, filtered by
  language, test and run length.

`BENCH_DB=/path/to/bench.db` reads another database.
