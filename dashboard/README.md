# Benchmark dashboard

A Next.js + shadcn/ui view of `results/bench.db`, the SQLite file `bm load`
writes. It is not part of the Encore app: it reads the database read-only on
every request, so a new run shows on the next reload.

```sh
bm up                           # starts it with the app, on http://localhost:3100
                                # (and runs npm ci first when its packages are missing or out of date)
bm ui                           # opens it in the browser
```

Dark, in three tabs: Overview, Runs and All results.

- **Leaderboard:** latest 30 s result per test and language (or another run
  length), shaded by its share of the best in the row; switch the metric
  between req/s, p50, p99 and memory.
- **Test detail:** click a test for its bars and its history over every run.
- **All results:** every stored result, sortable by any column, filtered by
  language, test and run length.

- **Run benchmark:** pick languages, tests and a length; it runs `bm load`
  in the background and the page follows it step by step (progress, time
  left, each result as it lands), with a Stop button. Runs started from the
  terminal show there too: `bm load` writes `.bench/load-progress.json`.
  While a run is going the page does not probe the services, so it adds no
  requests to the one being measured.

`BENCH_DB=/path/to/bench.db` reads another database.
