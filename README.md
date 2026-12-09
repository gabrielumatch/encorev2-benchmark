# encorev2: users CRUD benchmark

The same users CRUD in five services: one per Encore language, with
TypeScript on both Bun and Node. Each runs on the usual framework for its
language or runtime, and each has its own Postgres database:

| Service        | Folder              | Language   | Server                 | Database        |
|----------------|---------------------|------------|------------------------|-----------------|
| `users-go`     | `languages/go`      | Go         | `net/http` (ServeMux)  | `users_go`      |
| `users-bun`    | `languages/bun`     | TypeScript | `Bun.serve` (Bun)      | `users_bun`     |
| `users-node`   | `languages/node`    | TypeScript | `node:http` (Node)     | `users_node`    |
| `users-python` | `languages/python`  | Python     | FastAPI                | `users_python`  |
| `users-rust`   | `languages/rust`    | Rust       | Axum                   | `users_rust`    |

The service name (`users-go`) is what URLs and databases use, and the folder
is only where its code lives.

Every service is exposed through the `api` gateway (`gateway/`).

## Contract (identical in all five)

`<svc>` is the service name, e.g. `users-go`.

| Method   | Path                  | Body                                   | Success |
|----------|-----------------------|----------------------------------------|---------|
| `GET`    | `/<svc>/users`        | none (first 100 users, by id)          | 200     |
| `POST`   | `/<svc>/users`        | `{"username", "password"}`, both required | 201  |
| `GET`    | `/<svc>/users/{id}`   | none                                   | 200     |
| `PATCH`  | `/<svc>/users/{id}`   | `{"username"?, "password"?}`, at least one | 200 |
| `DELETE` | `/<svc>/users/{id}`   | none                                   | 204     |

- A user is returned as `{"id", "username", "created_at", "updated_at"}`. The
  password hash is never returned. Postgres formats the timestamps, so they
  are byte-identical across services.
- Errors are `{"error": "<message>"}`, with the same messages everywhere:
  - 400 when the body is not a JSON object, or a field is not a string.
  - 400 when the username is not 3–32 of `A-Z a-z 0-9 _ . -`.
  - 400 when the password is not 8–72 bytes (72 is bcrypt's limit).
  - 400 for a `PATCH` with no fields, or an id that is not 1..2^63-1.
  - 404 when the user is missing.
  - 409 when the username is taken.
- A field set to `null` counts as absent, and unknown fields are ignored.
- Passwords are hashed with bcrypt, off the event loop or async runtime: a
  thread in Python, `spawn_blocking` in Rust, Bun's worker thread in
  `users-bun`, and libuv's thread pool (the native `bcrypt` package) in
  `users-node`.
  The cost is the `bcrypt_cost` value in each service's `settings.config.toml`
  (default 10), and changes apply while the app runs. A lower cost, such as 4,
  makes the benchmark measure the stack and the database instead of bcrypt.
  Keep the same value in all five.

The schema is `migrations/1_create_users.up.sql`, byte-identical in every
service (`src/migrations/` in Rust).

## Run

```sh
encore run
```

Requires Go, Bun, Node, uv (it fetches Python 3.14) and Rust (`cargo`) on the PATH
of the Encore daemon. If you install a toolchain while the daemon is running,
restart the daemon.

Through the gateway: `http://127.0.0.1:4000/api/<svc>/users`. Use
`127.0.0.1`, not `localhost`, if another process also listens on port 4000
over IPv6.

## The `bm` CLI

`bm` runs, checks and benchmarks the services. It runs on Node, which
executes the TypeScript in `cli/` directly, and it never prompts, so scripts
and agents can use it too. Results go to stdout and progress to stderr.
`--json` prints a single JSON document. The exit code is 0 on success, 1 on
failure, 2 for bad flags and 130 after Ctrl-C.

| Command | What it does |
|---|---|
| `bm` | Open the menu: pick an action with the arrows or 1–9; the app's state is shown at the bottom |
| `bm services` | List the services found in `languages/` |
| `bm up` | Start the app (`encore run`) and the results dashboard in the background, and wait until they answer (`--no-dashboard` to skip it) |
| `bm status` | Show which services answer (exit 1 if any is down) |
| `bm parity` | Check that every language returns the same statuses and bodies as `users-go` |
| `bm load` | Load-test the benchmark endpoints with ApacheBench; every run is stored in `results/bench.db` (`--no-save` for quick checks) |
| `bm rerun --test <test>` | Run one benchmark again |
| `bm history` | Table of the latest 30 s result of each benchmark, per language |
| `bm ui` | Open the results dashboard (http://localhost:3100) in the browser; starts it if needed |
| `bm down` | Stop the app and the dashboard (database data is kept) |

```sh
bm up
bm parity                                   # CRUD and benchmark endpoints, against users-go
bm load --tests sort,search                 # only these tests; groups expand (sort = sort:merge, sort:builtin)
bm load -s rust,go -t cpu --seconds 10      # some services, shorter runs
bm load --json --out results/run.json       # keep the numbers
bm load --dry-run                           # print the plan without running it
bm down
```

To run `bm` from any folder, link it into a directory on your PATH once:

```sh
ln -sf "$PWD/bm" /opt/homebrew/bin/bm   # or ~/.local/bin, from the repo root
```

Without the link, use `./bm` from the repo root.

### Results database

Every `bm load` run is stored in `results/bench.db`, a SQLite file committed
with the repo, so the history travels with the code. Each run records when it
ran, the commit (and whether `languages/` had uncommitted changes), the test
length, the concurrency and the machine. Each result records the language,
the test, what did the work (`hand`, or a library such as `Bun.Image`), req/s,
every latency percentile and the service's memory.

```sh
sqlite3 results/bench.db "SELECT lang, test, impl, round(rps) FROM results JOIN runs ON runs.id = run_id WHERE seconds = 30 ORDER BY test, rps DESC"
```

`bm history` and the dashboard rank only 30 s runs, so a quick 2 s check
never stands in for a measurement. The runs from before the database were
imported from their JSON files (`runs.imported_from`), without a commit.

Services can be named by folder (`go`) or by service name (`users-go`), in a
comma list or as repeated flags. `bm <command> --help` lists each
command's flags.

While `load` runs in a terminal, a progress line shows the current test,
its progress, the overall percentage and the time left, and each result row
prints as soon as its test ends. Without a terminal, the CLI prints one plain
line per test instead.

`bm parity` runs `bench/parity.sh`, which makes 32 CRUD requests covering
valid input, every validation error, 404 and 409, and `bench/parity-bench.sh`,
which calls the benchmark endpoints. Each script replaces ids, timestamps and
its run's random token, so two services' outputs can be compared line by
line.

Tests and type check:

```sh
node --test 'cli/test/*.test.ts'
languages/node/node_modules/.bin/tsc -p cli
```

## Benchmark endpoints

Each service also has six endpoints that skip bcrypt and the database, so
they show the language and its HTTP stack. Each one is in its own file under
`bench/` in the service (`src/bench/` in Rust):

| Endpoint            | What it does                                      | What it measures          |
|---------------------|---------------------------------------------------|---------------------------|
| `GET /<svc>/ping`   | `{"ok":true}`                                     | Cost of the HTTP stack alone |
| `GET /<svc>/json`   | Builds 1000 objects per request and serializes them (~87 KB) | Allocation and JSON encoding |
| `GET /<svc>/cpu?n=N`| Counts primes up to N (default 50000, max 1000000) by trial division | Raw CPU work |
| `GET /<svc>/sort?n=N&algo=merge\|builtin` | Generates N numbers (default 10,000) and sorts them with a hand-written merge sort or the standard library's sort | Loops and array access, or the standard sort |
| `GET /<svc>/search?algo=linear\|binary\|hash` | Looks values up: a linear scan, a hand-written binary search, or the standard hash set | Simple loops, branches, or the standard hash set |
| `GET /<svc>/image?op=resize\|blur` | Builds a 320×240 RGB image from a formula, then resizes it to 200×150 (bilinear) with each language's usual image library, or applies a 3×3 box blur by hand with integer math | resize: the ecosystem's image library; blur: tight loops over a byte array |

Every service generates the same numbers with the same xorshift32 generator
and a fixed seed, and the same image pixels from the same formula, so sort,
search and image return identical results everywhere. `bm parity` checks
them; for image it compares a checksum and an FNV-1a hash of every output
byte.

`resize` uses the image library a service in that language would use, all
with their bilinear filter:

| Service | Library | Runs on |
|---|---|---|
| Go | `golang.org/x/image/draw` (`BiLinear`) | the request's goroutine |
| Bun | `Bun.Image`, built in | Bun's worker threads |
| Node | `sharp` (libvips) | libvips's thread pool |
| Python | Pillow | a worker thread (`asyncio.to_thread`); Pillow releases the GIL |
| Rust | `image` crate (`imageops::resize`, `Triangle`) | the request's task |

Each library rounds differently, so `bm parity` compares resize by size only.
Only Bun pays an extra round trip: `Bun.Image` takes and returns encoded
images, so the service passes the pixels in as an uncompressed BMP and reads
them back from a PNG with compression 0. `blur` stays hand-written
everywhere, the same algorithm in every language, and is compared byte for
byte.

Run them with `bm load` (see above). It uses ApacheBench (`ab`,
preinstalled on macOS) with keep-alive, calls each service directly on the
app port without the gateway. Its `mem` column is the resident memory of the
service process right after each test; it is a measurement, not a test.

## Results

Measured on 2026-12-09 on an Apple M5 Pro (18 cores, 48 GB) under
`encore run`. The load test (then `bench/load.sh`, now `bm load`) ran one service at a time and one test at a
time, each for **30 s** with 10 concurrent keep-alive connections, after 50
warm-up requests. Bun and Node were measured together in a later run, after
the TypeScript service was split into `users-bun` and `users-node`. No request failed. Each test made between about 20,000
(Python `/cpu`) and 1.6 million (Rust `/ping`) requests.

Latencies are in milliseconds. They come from the CSV that `ab -e` writes,
with fractions of a millisecond: `ab`'s own summary rounds to whole
milliseconds, which hides everything under 1 ms. `min` and `max` are the
fastest and slowest request, and `avg` is the mean. With 10 connections
open, each latency includes the time a request waits for its turn.

`% of fastest` is a service's req/s as a share of the fastest service on
that test: 50% means it handled half as many requests. In the memory,
startup and bcrypt tables, `vs best` is how much more a service needed than
the lowest one: +100% means twice as much.

Three factors apply to every result below:

- **Cores.** The 10 connections let a runtime use several cores at once, but
  not every runtime can:

  | Service | Cores it can use | Why |
  |---|---|---|
  | Go | up to all 18 | The scheduler spreads goroutines over every core (`GOMAXPROCS` = 18) |
  | Rust | up to all 18 | Tokio's multi-thread runtime starts one worker thread per core |
  | Bun | 1 | JavaScript runs on one thread, with one event loop |
  | Node | 1 | Same model as Bun: one JavaScript thread, one event loop |
  | Python | 1 | One process with asyncio, and the GIL rules out parallel Python code |

  This table describes how each runtime works. CPU use was not measured
  during the tests.
- **Overhead outside the service.** Every request passes through Encore's
  local proxy, and `ab` itself runs on a single thread. On the lightest tests,
  those two take up much of the measured time, so the gaps between Rust, Go
  and Bun look smaller than they are.
- **`max` is an outlier.** Over 30 s, the slowest request catches whatever
  else happened on the machine or in the runtime: a garbage collection, the
  OS scheduling another process, Encore writing traces. That is why Rust's
  `max` is about 9–10 ms on every test although its p99 stays under 0.5 ms.
  Compare services by p50 through p99.

Throughput matched earlier 2 s runs within about 10%, except Bun's, which
moves the most between runs: on `json`, its two 30 s runs gave 4,554 and
5,685 req/s. The tables use Bun's later run, measured alongside Node.

### 1. HTTP overhead: `GET /ping`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 52,887 | 100% | 0.07 | 0.19 | 0.18 | 0.21 | 0.25 | 0.28 | 0.35 | 9.03 |
| Go | 31,140 | 59% | 0.09 | 0.32 | 0.29 | 0.41 | 0.49 | 0.56 | 0.70 | 7.84 |
| Bun | 28,589 | 54% | 0.06 | 0.35 | 0.30 | 0.40 | 0.52 | 0.63 | 1.24 | 3.43 |
| Node | 18,819 | 36% | 0.09 | 0.53 | 0.46 | 0.64 | 0.87 | 1.01 | 1.39 | 4.96 |
| Python | 14,737 | 28% | 0.16 | 0.68 | 0.66 | 0.78 | 0.90 | 0.98 | 1.17 | 2.40 |

**What it measures.** The response is `{"ok":true}`, so the request does
almost no work. What remains is the cost of the HTTP server: parsing the
request, routing it, Encore's tracing, and writing the response.

**Why these results.** Axum on Hyper (Rust) has a very lean HTTP path, and
its curve is also the tightest: p99 is only twice p50. Go's `net/http` and
`Bun.serve` tie up to p75. Past that, Bun's tail grows (p99 1.24 ms against
Go's 0.70 ms): with a single thread, any pause, such as a garbage
collection, delays every request waiting behind it. Node uses the same
model as Bun but answers a third fewer requests: Bun's HTTP server is native
code, while `node:http` builds its request and response objects, headers
and streams in JavaScript. Python handles every request with interpreted code (the ASGI layers, FastAPI's router and
Starlette's response objects), so even its p50 is more than twice Go's.
Rust is probably capped here by `ab` and the proxy rather than by its own
speed.

### 2. Serialization: `GET /json`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 17,109 | 100% | 0.33 | 0.58 | 0.56 | 0.64 | 0.74 | 0.81 | 0.96 | 9.44 |
| Go | 6,307 | 37% | 0.35 | 1.58 | 1.50 | 1.94 | 2.31 | 2.56 | 3.13 | 26.72 |
| Bun | 5,685 | 33% | 0.19 | 1.76 | 1.50 | 2.14 | 2.77 | 3.32 | 4.87 | 13.82 |
| Node | 4,346 | 25% | 0.62 | 2.30 | 1.98 | 2.46 | 3.47 | 4.06 | 5.44 | 237.34 |
| Python | 1,415 | 8% | 1.20 | 7.07 | 6.91 | 7.30 | 7.83 | 8.30 | 9.49 | 12.12 |

**What it measures.** Each request builds 1000 objects and serializes them
into about 87 KB of JSON. That is allocation plus JSON encoding, the everyday
work of an API.

**Why these results.** serde generates the serialization code for each type
at compile time, with no reflection and few allocations. That is why Rust
handles 2.7 times as many requests as Go, and its p99 (0.96 ms) is below
Go's p50. Go's `encoding/json` reads struct tags through reflection at
runtime, which costs more. It also allocates a lot, so the garbage collector
spreads Go's latencies: p99 is twice p50, and the 26.72 ms `max` is most
likely a collection. Bun builds the objects in JavaScriptCore's JIT and
serializes them with native `JSON.stringify`. Its fastest request (0.19 ms)
is the quickest of all, but everything runs on one thread, so requests queue
and its p90–p99 grow quickly. Node does the same work in V8 and comes close
to Bun up to p99. Its 237 ms `max` was a single pause, most likely a major
garbage collection of V8's heap, which had grown to about 250 MB (see
Memory). Python creates 1000 dicts in interpreted code, then `json.dumps`
walks them object by object: 3 to 12 times slower than the others.

### 3. Raw CPU: `GET /cpu?n=10000`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 38,496 | 100% | 0.11 | 0.26 | 0.25 | 0.29 | 0.34 | 0.38 | 0.47 | 10.18 |
| Go | 21,835 | 57% | 0.13 | 0.46 | 0.45 | 0.56 | 0.67 | 0.75 | 0.94 | 12.88 |
| Bun | 12,185 | 32% | 0.12 | 0.82 | 0.70 | 0.94 | 1.31 | 1.55 | 2.05 | 4.99 |
| Node | 7,574 | 20% | 0.23 | 1.32 | 1.15 | 1.41 | 2.04 | 2.35 | 3.00 | 19.25 |
| Python | 653 | 2% | 2.25 | 15.30 | 15.08 | 15.59 | 16.31 | 16.93 | 18.92 | 23.35 |

**What it measures.** Each request counts the primes up to 10,000 by trial
division, with the same loops and integer arithmetic in every language. No
I/O and no libraries: the language and its compiler or VM alone.

**Why these results.**

- **Rust and Go** compile to native code, and both spread requests over
  several cores. Rust's LLVM optimizes tight loops better than Go's compiler.
- **Bun** JIT-compiles the loop to native code too. Its fastest request
  (0.12 ms) equals Go's (0.13 ms), so once compiled, the code runs about as
  fast. Its average is almost twice Go's because all 10 connections share
  one core and queue behind each other.
- **Node** also JIT-compiles the loop, with V8, and also runs on one core,
  yet it handles 38% fewer requests than Bun and its fastest request takes
  twice as long (0.23 ms against 0.12 ms). Part of that gap is the slower
  `node:http` layer measured in `ping`. The rest is how each engine compiled
  this loop: JavaScriptCore produced faster code for this integer-heavy loop
  than V8 did. That holds for this loop, not for JavaScript in general.
- **Python** interprets each operation (`%`, `*`, `+=`, comparisons) as a
  separate bytecode on generic integer objects. Its fastest request,
  2.25 ms, is roughly the cost of the computation itself, about 20 times
  Rust's or Go's. With one core under the GIL, the 10 connections queue, so a
  typical request waits about 15 ms. That puts it 12 to 59 times behind the
  others in throughput, the clearest gap between the languages in this
  benchmark.

At n=10,000, each request probably does only tens of microseconds of work in
Rust or Go, so the proxy still weighs a lot for them.
`bm load -t cpu --cpu-n 100000` makes the test weigh the language more.

### 4. Sorting: `GET /sort?algo=merge|builtin`

Each request generates 10,000 pseudo-random numbers and sorts them. Measured
on 2026-12-09 in a separate run with the same settings (30 s, concurrency 10).

**Hand-written merge sort (`algo=merge`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 17,303 | 100% | 0.36 | 0.58 | 0.56 | 0.62 | 0.69 | 0.73 | 0.84 | 168.10 |
| Go | 9,721 | 56% | 0.40 | 1.03 | 1.00 | 1.18 | 1.36 | 1.49 | 1.75 | 4.80 |
| Bun | 2,191 | 13% | 1.05 | 4.56 | 4.07 | 4.52 | 7.37 | 8.23 | 9.39 | 24.48 |
| Node | 1,513 | 9% | 1.03 | 6.61 | 6.09 | 7.03 | 9.70 | 12.15 | 14.95 | 59.46 |
| Python | 144 | 0.8% | 7.31 | 69.22 | 68.88 | 69.62 | 70.48 | 71.71 | 82.26 | 109.37 |

**Standard library sort (`algo=builtin`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 31,964 | 100% | 0.17 | 0.31 | 0.30 | 0.34 | 0.38 | 0.41 | 0.49 | 154.49 |
| Go | 10,345 | 32% | 0.34 | 0.97 | 0.94 | 1.12 | 1.28 | 1.40 | 1.65 | 15.74 |
| Bun | 835 | 3% | 1.73 | 11.98 | 10.85 | 11.64 | 13.66 | 21.34 | 23.24 | 35.16 |
| Node | 742 | 2% | 1.75 | 13.48 | 12.19 | 12.83 | 22.52 | 24.30 | 26.52 | 39.18 |
| Python | 453 | 1% | 2.62 | 22.05 | 21.76 | 22.17 | 22.77 | 23.46 | 28.79 | 41.06 |

**What it measures.** `merge` is the same bottom-up merge sort, written by
hand in every language: about 130,000 comparisons and copies between two
arrays, with nothing from a library. `builtin` is what you would write in
practice: `sort_unstable` (Rust), `slices.Sort` (Go),
`Array.prototype.sort` with a numeric comparator (Bun, Node) and `list.sort`
(Python). Both include generating the numbers, which every request does.

**Why these results.**

- **Rust** compiles the loops to tight native code, and LLVM removes most
  array bounds checks. Its standard `sort_unstable`, a pdqsort specialized for
  `u32` at compile time, is almost twice as fast as its merge sort.
- **Go** also runs native code on several cores, but keeps more bounds checks
  and optimizes less, so it reaches 56% of Rust with the same algorithm. Its
  `slices.Sort` is barely faster than its own merge sort.
- **Bun and Node** compile the merge sort with their JIT, but the fastest
  request (about 1 ms against Go's 0.40 ms) shows the code is already 2.5
  times slower before any queueing, and the 10 connections then share one
  core. Their built-in sort is *slower* than the hand-written one, 2.6 times
  on Bun and 2 times on Node: `Array.prototype.sort` calls the comparator
  function `(a, b) => a - b` for every comparison, and that call costs more
  than the comparison itself.
- **Python** is the reverse. Its merge sort is interpreted, line by line,
  and comes last at 0.8% of Rust. Its `list.sort` is Timsort written in C,
  three times faster than its own merge sort. It stays last because the
  request still generates the 10,000 numbers in interpreted Python, which
  likely takes most of its 2.62 ms minimum.

### 5. Searching: `GET /search?algo=linear|binary|hash`

| `algo` | Data, rebuilt on every request | Lookups |
|---|---|---|
| `linear` | 10,000 pseudo-random numbers | 100 values, half present, each found by scanning from the start |
| `binary` | The sorted list 0, 2, 4, … (100,000 items) | 10,000 pseudo-random values, with a hand-written binary search |
| `hash` | A standard hash set of 100,000 pseudo-random numbers | 10,000 pseudo-random values |

| Service | linear req/s | % | binary req/s | % | hash req/s | % |
|---|---:|---:|---:|---:|---:|---:|
| Rust | 20,774 | 100% | 12,337 | 100% | 6,079 | 100% |
| Go | 13,951 | 67% | 6,554 | 53% | 3,489 | 57% |
| Node | 3,369 | 16% | 1,004 | 8% | 328 | 5% |
| Bun | 2,995 | 14% | 1,168 | 9% | 488 | 8% |
| Python | 118 | 0.6% | 76 | 0.6% | 45 | 0.7% |

Latency (ms) at p50 / p99:

| Service | linear | binary | hash |
|---|---:|---:|---:|
| Rust | 0.46 / 0.68 | 0.80 / 1.24 | 1.61 / 2.37 |
| Go | 0.69 / 1.24 | 1.48 / 2.62 | 2.77 / 4.98 |
| Node | 2.62 / 5.74 | 8.46 / 22.00 | 27.00 / 59.75 |
| Bun | 2.98 / 6.59 | 7.53 / 18.56 | 17.91 / 44.30 |
| Python | 84.27 / 94.65 | 137.36 / 198.00 | 215.38 / 316.69 |

**What it measures.** `linear` is the simplest possible loop: about 750,000
comparisons per request. `binary` makes many small, unpredictable branches
(17 steps per lookup) and first builds a 100,000-item list. `hash` measures
the standard hash set: inserting 100,000 numbers, then 10,000 lookups. In
every case, building the data is part of the request.

**Why these results.**

- **Rust and Go** keep their lead in all three. In `hash`, Rust is still
  first with its default SipHash hasher, which resists hash-flooding attacks
  and is not the fastest one available.
- **Node beats Bun only in `linear`** (3,369 against 2,995 req/s), the one
  test that is nothing but a tight loop over an array, which V8 optimizes
  well. Wherever more data is allocated (`binary`, `hash`), Bun is ahead,
  and in `hash`, inserting 100,000 numbers into a `Set`, Bun does 49% more
  requests than Node.
- **Python** stays below 1% of Rust in all three. In `hash`, the set itself
  is implemented in C, but the request still runs 110,000 interpreted
  iterations to generate and insert the numbers, so each request takes at
  least 24 ms.

**Rust's `max` in both sections.** Rust ran last in this round, while other
work ran on the same machine. Its slowest requests, 148 to 417 ms, most
likely come from that rather than from Rust: its p99 stays under 2.4 ms in
every test.

### 6. Images: `GET /image?op=resize|blur`

A 320×240 RGB image, built from a formula on every request, then resized to
200×150 with each language's usual library, or blurred with a hand-written
3×3 box blur. Measured on 2026-12-09 (run 15 in `results/bench.db`), 30 s at
concurrency 10, nothing else running.

**Resize, with the language's library**

| Service | Library | req/s | % of fastest | min | p50 | p99 | max |
|---|---|---:|---:|---:|---:|---:|---:|
| Rust | `image` crate | 10,318 | 100% | 0.65 | 0.95 | 1.38 | 5.04 |
| Go | `x/image/draw` | 4,833 | 47% | 0.95 | 2.00 | 3.23 | 18.21 |
| Bun | `Bun.Image` | 2,387 | 23% | 1.47 | 3.66 | 8.95 | 37.25 |
| Node | `sharp` | 1,225 | 12% | 1.66 | 8.07 | 10.76 | 15.39 |
| Python | Pillow | 44 | 0.4% | 24.94 | 207.89 | 334.57 | 354.13 |

**Blur, hand-written in every language**

| Service | req/s | % of fastest | min | p50 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|
| Rust | 9,654 | 100% | 0.71 | 1.02 | 1.57 | 23.87 |
| Go | 2,507 | 26% | 2.98 | 3.92 | 5.14 | 11.39 |
| Node | 494 | 5% | 2.26 | 18.39 | 38.87 | 53.52 |
| Bun | 425 | 4% | 2.82 | 21.07 | 45.46 | 133.93 |
| Python | 5 | 0.05% | 216.94 | 2,197.59 | 2,249.83 | 2,249.83 |

**What it measures.** `blur` is about 2 million additions over a byte array
per request: the language and its compiler alone. `resize` is what a service
would really write: build the pixels, then call the ecosystem's image
library.

**Why these results.**

- **Blur:** Rust compiles the nine reads per byte to tight native code and
  removes most bounds checks; it is 3.9 times Go. Node beats Bun here for the
  same reason as in `search:linear`: in this kind of tight loop over a typed
  array, V8's optimizing compiler produces faster code than JavaScriptCore's.
  Running the same function 1,000 times without HTTP: Node 1.63 ms, Bun
  1.84 ms. Python interprets about 2 million loop iterations per request, so
  each request takes more than 2 s.
- **Resize:** this image is small, so a library's fixed cost per call
  matters as much as its resampling speed. Rust's and Go's libraries run in
  the request's own thread, with nothing to set up. `sharp` sets up a libvips
  pipeline and hands the work to libvips's thread pool on every call; for a
  200×150 output that costs more than the arithmetic. In 10 s runs, Node's
  hand-written resize did about 2,150 req/s, against 1,225 with `sharp`.
  `Bun.Image` also works on another thread and adds a BMP-in, PNG-out round
  trip, yet it did 2,387 req/s, against about 1,730 for Bun's hand-written
  resize: its native resize is fast enough to pay for the detour. Python
  spends most of each request building the 230,400 source bytes in
  interpreted Python (about 35 ms); Pillow's resize itself is quick.

### 7. Memory: process RSS after the load

| Service | RSS after the latest 30 s run | vs best | Range over all runs |
|---|---:|---:|---:|
| Python | 51 MB | best | 51–100 MB |
| Rust | 61 MB | +20% | 61–92 MB |
| Go | 91 MB | +78% | 83–91 MB |
| Bun | 154 MB | +202% | 91–172 MB |
| Node | 249 MB | +388% | 249–460 MB |

**What it measures.** The resident memory of each service process after its
tests. For Bun, the latest run and the range over four runs. For the others,
the 30 s run and the range over three runs (the two 2 s runs and the 30 s
run).

**Why these results.** All five load Encore's native runtime, which likely
accounts for most of the baseline. That would explain why Rust and Go, which
usually need only a few MB on their own, use 60–90 MB here. The figures move
by tens of MB between runs, because each runtime returns freed memory to the
system at its own moments. So read this table as a ranking, not as exact
values. The two JavaScript runtimes are clearly the heaviest: each adds its
engine, its JIT-compiled code and a garbage-collected heap that grows under
load. Node is the largest: about 250 MB after the ping, json and cpu tests,
and 460 MB after the sort and search tests, which allocate far more. V8 lets its heap grow a lot before
a major collection, which is also why Node had the slowest single request
(237 ms) in `json`.

### 8. Startup: build done to ready, from the `encore run` log

| Service | Startup | vs best |
|---|---:|---:|
| Bun | 0.11 s | best |
| Node | 0.21 s | +91% |
| Python | 0.47 s | +327% |
| Go | 0.52 s | +373% |
| Rust | 0.58 s | +427% |

**What it measures.** The time from a finished build until the service
answers. It includes Encore initializing its runtime and connecting to
Postgres.

**Why these results.** Bun runs the TypeScript directly, and its startup is
very short. Node also runs the TypeScript directly, by stripping the types,
and takes about twice as long. Python's time goes into importing FastAPI, Pydantic and the
Encore SDK. For Go and Rust, Encore's step includes preparing and launching
the binary, so these numbers mostly measure Encore's dev tooling. The
compiled binaries start faster than this when run directly, and their build
time (about 1.5 s for Go and 5.6 s for Rust, incremental) is not included.

### 9. CRUD write with bcrypt: `PATCH /users/{id}` with a password

Five sequential requests with `bcrypt_cost = 10`:

| Service | Time per request | vs best |
|---|---:|---:|
| Rust | ~46 ms | best |
| Bun | ~46 ms | best |
| Python | ~47 ms | +2% |
| Go | ~50 ms | +9% |
| Node | ~54 ms | +17% |

**What it measures.** One realistic write: validating the input, hashing the
new password with bcrypt, and running an `UPDATE` in Postgres.

**Why these results.** All five are close: Node is about 8 ms slower, the
others are within 4 ms of each other. bcrypt at cost 10 takes about
40 ms in every language, and in all five it runs in native code: Go's
`x/crypto`, Rust's `bcrypt` crate, Bun's built-in native version, the native `bcrypt` package on Node, and
Python's
Rust-based extension. When a request is dominated by a fixed-cost algorithm
or by the database, the language barely shows, which is why tests 1–3 leave
bcrypt and Postgres out. Rust took ~170 ms before `opt-level = 3`, because the
debug build ran bcrypt unoptimized.

## Benchmark caveats

`encore run` is dev mode, with a single Python process and tracing on for
every request. Use its numbers to compare the services with each other, not as
production figures. Production builds come from `encore build` (`dist`, `oci`
or `docker`).

`encore run` builds Rust with Cargo's `dev` profile, so `languages/rust/Cargo.toml`
sets `opt-level = 3` for it. Without that setting, a debug build made
`PATCH {"password"}` take about 170 ms instead of about 46 ms.
