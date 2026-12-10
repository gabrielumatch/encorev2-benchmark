# encorev2 benchmark

<p align="center">
  <a href="https://gabrielumatch.github.io/encorev2-benchmark/"><img alt="See the latest results" src="https://img.shields.io/badge/%E2%96%B6%20See%20the%20latest%20results-live%20dashboard-e05297?style=for-the-badge" height="40"></a>
</p>

The same benchmarks in **Go, Bun, Node, Python and Rust**, run side by side
by [Encore](https://encore.dev): HTTP overhead, JSON, CPU, sorting,
searching, images, and basic CRUD on Postgres. A CLI (`bm`) runs the app and
the load tests, every result is stored in a SQLite file in the repo, and a
dashboard shows them.

<a href="https://gabrielumatch.github.io/encorev2-benchmark/"><img alt="The results dashboard: click to open it" src="docs/img/dashboard.png"></a>

<p align="center"><b><a href="https://gabrielumatch.github.io/encorev2-benchmark/">Open the live dashboard →</a></b><br>
<sub>Republished to GitHub Pages on every push to <code>main</code>, from the <code>results/bench.db</code> committed there (<code>.github/workflows/pages.yml</code>).</sub></p>

## Results at a glance

<!-- results:start -->
Requests per second: the newest 30 s result of each test in each language
(runs 19, 20, 21 and 22), on Apple M5 Pro, 18 cores, 48 GB,
under `encore run` with Encore 2.0.6, sent straight to each service's process
with 10 keep-alive connections. Higher is better; the best of each row is
in bold. This table is generated from `results/bench.db` on every push to `main`.

| req/s | Rust | Go | Bun | Node | Python |
|---|---:|---:|---:|---:|---:|
| `ping` | **103,425** | 42,066 | 60,674 | 34,008 | 27,161 |
| `json` | **22,444** | 9,590 | 7,378 | 5,615 | 1,649 |
| `parse` | **18,456** <sub>serde_json</sub> | 4,963 <sub>encoding/json</sub> | 5,375 <sub>JSON.parse + checks</sub> | 3,767 <sub>JSON.parse + checks</sub> | 1,144 <sub>pydantic</sub> |
| `cpu` | **70,934** | 27,694 | 17,628 | 10,620 | 726 |
| `regex` | **23,409** <sub>regex crate</sub> | 1,083 <sub>regexp</sub> | 3,824 <sub>RegExp</sub> | 2,460 <sub>RegExp</sub> | 540 <sub>re</sub> |
| `sort:merge` | **19,640** | 11,898 | 2,165 | 1,562 | 148 |
| `sort:builtin` | **43,167** | 13,973 | 854 | 742 | 447 |
| `search:linear` | **26,762** | 14,894 | 2,938 | 3,510 | 116 |
| `search:binary` | **13,826** | 8,256 | 1,087 | 1,213 | 94 |
| `search:hash` | **6,715** | 3,615 | 491 | 337 | 45 |
| `image:resize` | **11,618** <sub>image crate</sub> | 5,437 <sub>x/image/draw</sub> | 2,483 <sub>Bun.Image</sub> | 1,373 <sub>sharp</sub> | 197 <sub>numpy + Pillow</sub> |
| `image:blur` | **11,282** | 2,594 | 457 | 515 | 79 <sub>numpy</sub> |
| `crud:create` | **225** | 204 | **225** | 79 | 204 |
| `crud:read` | **46,774** | 18,414 | 25,775 | 16,515 | 7,435 |
| `crud:list` | **28,350** | 10,466 | 3,044 | 2,425 | 447 |
| `crud:update` | **27,354** | 12,074 | 13,980 | 11,192 | 6,173 |
| `crud:delete` | **35,870** | 18,830 | 20,154 | 15,073 | 10,427 |
<!-- results:end -->

- **Rust is the fastest on every test**, by 1.65× (`sort:merge`) to 6.1×
  (`regex`) over the runner-up; only `crud:create`, which is bcrypt, ties.
- **Bun beats Go on HTTP**: `ping`, `parse`, `regex`, and the CRUD reads,
  updates and deletes, on one thread against Go's 18 cores. Go's `regexp`
  is not compiled to machine code, and Bun's JIT-compiled `RegExp` does
  3.5× its requests.
- **Go is second wherever the work per request grows**: `json`, `cpu`,
  sorting, searching, images and `crud:list`.
- **Bun beats Node on HTTP and JSON**, but **Node wins the tight loops**
  (`search:linear`, `search:binary`, `image:blur`): there V8's optimizing
  compiler makes faster code than JavaScriptCore.
- **Python** keeps a quarter of Rust's pace on `ping`, but on the CPU-bound
  tests its interpreted loops make it 98× (`cpu`) to 230× (`search:linear`) slower. In
  `image` it uses numpy and Pillow, as Python image code does (run 22).
- **`crud:create` is bcrypt**: about 44 ms per request in every language,
  except Node, whose `bcrypt` package hashes 4 at a time on libuv's thread
  pool.
- **Go stalls on Postgres under load**: about once every 30 s, every query
  waits 1.7 s or more for Encore's runtime (2.0.4 and 2.0.6). That is Go's
  1.7 s `max` in the CRUD tests; Rust and Bun, on the same runtime, never
  stall.

Every table, the latency percentiles, memory, startup, and why each result
comes out this way: **[docs/results.md](docs/results.md)**.

## Quick start

After cloning, check the machine:

```sh
./bm setup          # checks every tool and version the repo needs; offers the fixes it can run
./bm setup --fix    # or run them without asking
```

It checks Encore (at the version the services pin), Go, Bun, Node, uv,
Rust, oha, Encore's local Postgres, the packages each part needs, and that
the Encore daemon sees the toolchains. For what it can't install itself
(rustup, a daemon started from a shell without the tools), it prints the
commands to run. To run `bm` from any folder, link it once:

```sh
ln -sf "$PWD/bm" /opt/homebrew/bin/bm    # or ~/.local/bin
```

Then:

```sh
bm up        # start the app and the dashboard (installing its packages if needed)
bm           # the menu: run benchmarks, see results, open the dashboard…
bm down      # stop both (database data is kept)
```

The dashboard is at http://localhost:3100. Through the gateway, the CRUD is
at `http://127.0.0.1:4000/api/<svc>/users` (use `127.0.0.1`: another
process may listen on port 4000 over IPv6).

## Running benchmarks

From the dashboard, **Run benchmark** picks languages, tests and a length.
It runs in the background, and the page follows it step by step, with a Stop
button; the new results show as soon as it ends.

![Run benchmark](docs/img/run-dialog.png)

![A benchmark running](docs/img/live.png)

From the terminal:

```sh
bm load -t image                       # one test group, every language, 30 s each
bm load -s rust,go -t cpu --seconds 10 # some languages, shorter runs
bm rerun --test sort:merge             # pick and rerun one test
bm history                             # latest 30 s result of each test
```

Runs started either way show live in the dashboard. Only one load test runs
at a time: two at once would share the CPU and skew each other.

## The `bm` CLI

`bm` with no arguments opens a menu that offers only what fits the app's
state, with the status at the bottom. With arguments it never prompts, so
scripts and agents can use it: results go to stdout, progress to stderr,
`--json` prints one JSON document, and the exit code is 0 on success, 1 on
failure, 2 for bad flags and 130 after Ctrl-C.

| Command | What it does |
|---|---|
| `bm` | Open the menu |
| `bm up` | Start the app (`encore run`) and the dashboard in the background; `--no-dashboard` skips the dashboard |
| `bm down` | Stop the app and the dashboard |
| `bm status` | Show which services answer (exit 1 if any is down) |
| `bm setup` | Check that the machine has everything the repo needs, and fix what it can (`--fix` without asking, `--json` for CI) |
| `bm load` | Load-test each service's own process with oha, one test at a time in every language (`--via app` goes through the app port instead); `--dry-run` prints the plan, `--no-save` skips the database |
| `bm rerun --test <test>` | Run one benchmark again |
| `bm history` | Latest 30 s result of each test, per language |
| `bm ui` | Open the dashboard in the browser, starting it if needed |
| `bm parity` | Check that every language returns the same statuses and bodies as Go |
| `bm services` | List the services found in `languages/` |

Languages can be named `go` or `users-go`, in a comma list or as repeated
flags; tests can be groups (`sort` is `sort:merge,sort:builtin`).
`bm <command> --help` lists each command's flags.

`bm parity` runs `bench/parity.sh` (32 CRUD requests: valid input, every
validation error, 404 and 409) and `bench/parity-bench.sh` (the benchmark
endpoints), replacing ids, timestamps and random tokens so two languages'
outputs compare line by line.

## Results database

Every `bm load` run is stored in `results/bench.db`, a SQLite file committed
with the repo, so the history travels with the code. A run records when it
ran, the commit (and whether `languages/` had uncommitted changes), the test
length, the concurrency and the machine. A result records the language, the
test, what did the work (`hand`, or a library such as `Bun.Image`), req/s,
every latency percentile and the service's memory.

```sh
sqlite3 results/bench.db "SELECT lang, test, impl, round(rps) FROM results JOIN runs ON runs.id = run_id WHERE seconds = 30 ORDER BY test, rps DESC"
```

`bm history` and the dashboard rank 30 s runs, so a quick check never
stands in for a measurement. The runs from before the database were imported
from their JSON files (`runs.imported_from`), without a commit.

## What is measured

Each language is one service, on the usual server for that language, with
its own Postgres database:

| Service | Folder | Server | Database |
|---|---|---|---|
| `users-go` | `languages/go` | `net/http` (ServeMux) | `users_go` |
| `users-bun` | `languages/bun` | `Bun.serve` | `users_bun` |
| `users-node` | `languages/node` | `node:http` | `users_node` |
| `users-python` | `languages/python` | FastAPI | `users_python` |
| `users-rust` | `languages/rust` | Axum | `users_rust` |

Every service has the same endpoints, one per benchmark:

| Test | Endpoint | What it does |
|---|---|---|
| `ping` | `GET /<svc>/ping` | Returns `{"ok":true}`: the HTTP stack alone |
| `json` | `GET /<svc>/json` | Builds and serializes 1,000 objects (~87 KB) |
| `parse` | `POST /<svc>/parse` | Decodes a 106 KB JSON array into typed, checked items, the language's usual way |
| `cpu` | `GET /<svc>/cpu?n=10000` | Counts primes by trial division |
| `regex` | `GET /<svc>/regex` | Finds e-mails and timestamps in 100 KB of log text with the standard regex engine |
| `sort:merge`, `sort:builtin` | `GET /<svc>/sort?algo=…` | Sorts 10,000 numbers by hand or with the standard library |
| `search:linear`, `search:binary`, `search:hash` | `GET /<svc>/search?algo=…` | Linear scan, hand-written binary search, standard hash set |
| `image:resize`, `image:blur` | `GET /<svc>/image?op=…` | Resizes a 320×240 image with the language's usual library, or blurs it (by hand; numpy in Python) |
| `crud:create`, `crud:read`, `crud:list`, `crud:update`, `crud:delete` | `/<svc>/users…` | Creates (with a bcrypt hash), reads, lists, renames and deletes users in Postgres, with the same validation everywhere ([contract](docs/crud.md)) |

Every language generates the same numbers and pixels from the same seed and
formula, so the results are identical and `bm parity` compares them. For
the CRUD tests, `bm load` keeps the same 100 users in every language's
database, and deletes the ones `crud:create` makes. oha sends the same
request over and over, so the writes (`crud:create`, `crud:update`,
`crud:delete`) use bm's own load client instead (`cli/loadgen`, in Go),
with the same connections and timing.

`encore run` is dev mode, with tracing on for every request and a single
Python process: compare the languages with each other, not with production
figures. More in [docs/results.md](docs/results.md#caveats).

## Layout

| Path | What it is |
|---|---|
| `languages/<lang>` | The five services, one per language |
| `gateway/` | The `api` gateway every service is exposed through |
| `cli/` | `bm`, TypeScript run directly by Node (`node --test 'cli/test/*.test.ts'`) |
| `dashboard/` | The results dashboard, Next.js and shadcn/ui; not part of the Encore app |
| `bench/` | The parity scripts |
| `results/bench.db` | Every stored run |
| `docs/` | Detailed results, the CRUD contract, screenshots |
