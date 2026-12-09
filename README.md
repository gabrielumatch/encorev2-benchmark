# encorev2 benchmark

The same benchmarks in **Go, Bun, Node, Python and Rust**, run side by side
by [Encore](https://encore.dev): HTTP overhead, JSON, CPU, sorting,
searching, images, and basic CRUD on Postgres. A CLI (`bm`) runs the app and
the load tests, every result is stored in a SQLite file in the repo, and a
dashboard shows them.

![The results dashboard](docs/img/dashboard.png)

## Results at a glance

Requests per second, latest 30 s run of each test, on an Apple M5 Pro (18
cores) under `encore run`, with 10 keep-alive connections. Higher is better;
the best of each row is in bold.

| req/s | Rust | Go | Bun | Node | Python |
|---|---:|---:|---:|---:|---:|
| `ping` | **58,964** | 32,276 | 41,196 | 27,361 | 20,799 |
| `json` | **17,109** | 6,307 | 5,685 | 4,346 | 1,415 |
| `cpu` | **38,496** | 21,835 | 12,185 | 7,574 | 653 |
| `sort:merge` | **17,303** | 9,721 | 2,191 | 1,513 | 144 |
| `sort:builtin` | **31,964** | 10,345 | 835 | 742 | 453 |
| `search:linear` | **20,774** | 13,951 | 2,995 | 3,369 | 118 |
| `search:binary` | **12,337** | 6,554 | 1,168 | 1,004 | 76 |
| `search:hash` | **6,079** | 3,489 | 488 | 328 | 45 |
| `image:resize` | **10,318** <sub>image crate</sub> | 4,833 <sub>x/image/draw</sub> | 2,387 <sub>Bun.Image</sub> | 1,225 <sub>sharp</sub> | 44 <sub>Pillow</sub> |
| `image:blur` | **9,654** | 2,507 | 425 | 494 | 5 |

- **Rust is the fastest on every test**, by 1.4× (`ping`) to 3.9× (`blur`)
  over the runner-up. Go comes second on everything except `ping`.
- **Bun beats Node on HTTP and JSON**, but **Node wins the tight loops**
  (`search:linear`, `image:blur`): there V8's optimizing compiler makes
  faster code than JavaScriptCore.
- **Go and Rust use every core**; Bun, Node and Python run JavaScript or
  Python on one thread, which widens the gap as the work per request grows.
- **Python** keeps a third of Rust's pace on `ping`, but on the CPU-bound
  tests its interpreted loops make it 60× (`cpu`) to 2,000× (`blur`) slower.
- **A library is not always faster than hand-written code**: on a small
  image, `sharp` pays a libvips pipeline per call and loses to Node's own
  resize; `Bun.Image` wins despite its BMP-in, PNG-out round trip.

Every table, the latency percentiles, memory, startup, bcrypt, and why each
result comes out this way: **[docs/results.md](docs/results.md)**.

## Quick start

You need Encore, Go, Bun, Node, uv (it fetches Python 3.14) and Rust
(`cargo`) on the PATH of the Encore daemon. `bm load` installs its load
client, [oha](https://github.com/hatoo/oha), with Homebrew the first time. If you install a toolchain while the Encore daemon runs,
restart the daemon. To run `bm` from any folder, link it once (or use
`./bm` from the repo root):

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
| `bm load` | Load-test each service's own process with oha, one language and one test at a time (`--via app` goes through the app port instead); `--dry-run` prints the plan, `--no-save` skips the database |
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
| `image:resize`, `image:blur` | `GET /<svc>/image?op=…` | Resizes a 320×240 image with the language's usual library, or blurs it by hand |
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
