# encorev2: users CRUD benchmark

The same users CRUD in four services, one per Encore language. Each runs on the
usual framework for its language, and each has its own Postgres database:

| Service            | Language   | Server                 | Database           |
|--------------------|------------|------------------------|--------------------|
| `users-go`         | Go         | `net/http` (ServeMux)  | `users_go`         |
| `users-typescript` | TypeScript | `Bun.serve` (Bun)      | `users_typescript` |
| `users-python`     | Python     | FastAPI                | `users_python`     |
| `users-rust`       | Rust       | Axum                   | `users_rust`       |

Every service is exposed through the `api` gateway (`gateway/`).

## Contract (identical in all four)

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
  thread in Python, `spawn_blocking` in Rust, and Bun's worker in TypeScript.
  The cost is the `bcrypt_cost` value in each service's `settings.config.toml`
  (default 10), and changes apply while the app runs. A lower cost, such as 4,
  makes the benchmark measure the stack and the database instead of bcrypt.
  Keep the same value in all four.

The schema is `migrations/1_create_users.up.sql`, byte-identical in every
service (`src/migrations/` in Rust).

## Run

```sh
encore run
```

Requires Go, Bun, uv (it fetches Python 3.14) and Rust (`cargo`) on the PATH
of the Encore daemon. If you install a toolchain while the daemon is running,
restart the daemon.

Through the gateway: `http://127.0.0.1:4000/api/<svc>/users`. Use
`127.0.0.1`, not `localhost`, if another process also listens on port 4000
over IPv6.

## Check that the services agree

```sh
bench/parity.sh users-go > /tmp/go.txt
bench/parity.sh users-rust > /tmp/rust.txt
diff /tmp/go.txt /tmp/rust.txt   # no output: same statuses and bodies
```

The script runs 32 requests (valid ones, every validation error, 404, 409),
replaces ids, timestamps and the run's random token, and prints status and
body.

## Benchmark endpoints

Each service also has three endpoints that skip bcrypt and the database, so
they show the language and its HTTP stack. Each one is in its own file under
`bench/` in the service (`src/bench/` in Rust):

| Endpoint            | What it does                                      | What it measures          |
|---------------------|---------------------------------------------------|---------------------------|
| `GET /<svc>/ping`   | `{"ok":true}`                                     | Cost of the HTTP stack alone |
| `GET /<svc>/json`   | Builds 1000 objects per request and serializes them (~87 KB) | Allocation and JSON encoding |
| `GET /<svc>/cpu?n=N`| Counts primes up to N (default 50000, max 1000000) by trial division | Raw CPU work |

`bench/parity-bench.sh <svc>` prints their output, so you can diff services
as with the CRUD.

### Run

```sh
bench/load.sh                  # ~6.5 min: each service, each test, 30 s at concurrency 10
bench/load.sh users-go         # one service
SECONDS_PER_TEST=5 bench/load.sh  # a quick pass
CPU_N=100000 bench/load.sh     # heavier /cpu requests
```

`bench/load.sh` runs ApacheBench (`ab`, preinstalled on macOS) with keep-alive,
straight to each service on the app port, skipping the gateway. It also
reports each service process's resident memory after its run.

## Results

Measured on 2026-12-09 on an Apple M5 Pro (18 cores, 48 GB) under
`encore run`. `bench/load.sh` ran one service at a time and one test at a
time, each for **30 s** with 10 concurrent keep-alive connections, after 50
warm-up requests. No request failed. Each test made between about 20,000
(Python `/cpu`) and 1.6 million (Rust `/ping`) requests.

Latencies are in milliseconds. They come from the CSV that `ab -e` writes,
with fractions of a millisecond: `ab`'s own summary rounds to whole
milliseconds, which hides everything under 1 ms. `min` and `max` are the
fastest and slowest request, and `avg` is the mean. With 10 connections
open, each latency includes the time a request waits for its turn.

Three factors apply to every result below:

- **Cores.** The 10 connections let a runtime use several cores at once, but
  not every runtime can:

  | Service | Cores it can use | Why |
  |---|---|---|
  | Go | up to all 18 | The scheduler spreads goroutines over every core (`GOMAXPROCS` = 18) |
  | Rust | up to all 18 | Tokio's multi-thread runtime starts one worker thread per core |
  | Bun | 1 | JavaScript runs on one thread, with one event loop |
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
had scored 42,612 req/s on `ping` and 7,478 on `json` in its first 2 s run.
The 30 s figures below are the ones to use.

### 1. HTTP overhead: `GET /ping`

| Service | req/s | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 52,887 | 0.07 | 0.19 | 0.18 | 0.21 | 0.25 | 0.28 | 0.35 | 9.03 |
| Go | 31,140 | 0.09 | 0.32 | 0.29 | 0.41 | 0.49 | 0.56 | 0.70 | 7.84 |
| Bun | 29,036 | 0.07 | 0.34 | 0.30 | 0.40 | 0.52 | 0.62 | 1.19 | 3.50 |
| Python | 14,737 | 0.16 | 0.68 | 0.66 | 0.78 | 0.90 | 0.98 | 1.17 | 2.40 |

**What it measures.** The response is `{"ok":true}`, so the request does
almost no work. What remains is the cost of the HTTP server: parsing the
request, routing it, Encore's tracing, and writing the response.

**Why these results.** Axum on Hyper (Rust) has a very lean HTTP path, and
its curve is also the tightest: p99 is only twice p50. Go's `net/http` and
`Bun.serve` tie up to p75. Past that, Bun's tail grows (p99 1.19 ms against
Go's 0.70 ms): with a single thread, any pause, such as a garbage
collection, delays every request waiting behind it. Python handles every
request with interpreted code (the ASGI layers, FastAPI's router and
Starlette's response objects), so even its p50 is more than twice Go's.
Rust is probably capped here by `ab` and the proxy rather than by its own
speed.

### 2. Serialization: `GET /json`

| Service | req/s | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 17,109 | 0.33 | 0.58 | 0.56 | 0.64 | 0.74 | 0.81 | 0.96 | 9.44 |
| Go | 6,307 | 0.35 | 1.58 | 1.50 | 1.94 | 2.31 | 2.56 | 3.13 | 26.72 |
| Bun | 4,554 | 0.29 | 2.20 | 1.99 | 2.46 | 3.37 | 3.98 | 5.00 | 9.22 |
| Python | 1,415 | 1.20 | 7.07 | 6.91 | 7.30 | 7.83 | 8.30 | 9.49 | 12.12 |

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
serializes them with native `JSON.stringify`. Its fastest request (0.29 ms)
is the quickest of all four, but everything runs on one thread, so requests
queue and its p90–p99 grow the fastest. Python creates 1000 dicts in
interpreted code, then `json.dumps` walks them object by object: 3 to 12
times slower than the others.

### 3. Raw CPU: `GET /cpu?n=10000`

| Service | req/s | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 38,496 | 0.11 | 0.26 | 0.25 | 0.29 | 0.34 | 0.38 | 0.47 | 10.18 |
| Go | 21,835 | 0.13 | 0.46 | 0.45 | 0.56 | 0.67 | 0.75 | 0.94 | 12.88 |
| Bun | 12,572 | 0.12 | 0.80 | 0.68 | 0.92 | 1.28 | 1.50 | 2.00 | 7.39 |
| Python | 653 | 2.25 | 15.30 | 15.08 | 15.59 | 16.31 | 16.93 | 18.92 | 23.35 |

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
- **Python** interprets each operation (`%`, `*`, `+=`, comparisons) as a
  separate bytecode on generic integer objects. Its fastest request,
  2.25 ms, is roughly the cost of the computation itself, about 20 times
  Rust's or Go's. With one core under the GIL, the 10 connections queue, so a
  typical request waits about 15 ms. That puts it 19 to 59 times behind the
  others in throughput, the clearest gap between the languages in this
  benchmark.

At n=10,000, each request probably does only tens of microseconds of work in
Rust or Go, so the proxy still weighs a lot for them.
`CPU_N=100000 bench/load.sh` makes the test weigh the language more.

### 4. Memory: process RSS after the load

| Service | RSS after the 30 s run | Range over 3 runs |
|---|---:|---:|
| Python | 51 MB | 51–100 MB |
| Rust | 61 MB | 61–92 MB |
| Go | 91 MB | 83–91 MB |
| Bun | 137 MB | 137–172 MB |

**What it measures.** The resident memory of each service process after its
tests. The range covers the two 2 s runs and the 30 s run.

**Why these results.** All four load Encore's native runtime, which likely
accounts for most of the baseline. That would explain why Rust and Go, which
usually need only a few MB on their own, use 60–90 MB here. The figures move
by tens of MB between runs, because each runtime returns freed memory to the
system at its own moments. So read this table as a ranking, not as exact
values. Only Bun is clearly the heaviest in every run: it adds the
JavaScriptCore engine, its JIT-compiled code and a garbage-collected heap
that grows under load.

### 5. Startup: build done to ready, from the `encore run` log

| Service | Startup |
|---|---:|
| Bun | 0.11 s |
| Python | 0.47 s |
| Go | 0.52 s |
| Rust | 0.58 s |

**What it measures.** The time from a finished build until the service
answers. It includes Encore initializing its runtime and connecting to
Postgres.

**Why these results.** Bun runs the TypeScript directly, and its startup is
very short. Python's time goes into importing FastAPI, Pydantic and the
Encore SDK. For Go and Rust, Encore's step includes preparing and launching
the binary, so these numbers mostly measure Encore's dev tooling. The
compiled binaries start faster than this when run directly, and their build
time (about 1.5 s for Go and 5.6 s for Rust, incremental) is not included.

### 6. CRUD write with bcrypt: `PATCH /users/{id}` with a password

Five sequential requests with `bcrypt_cost = 10`:

| Service | Time per request |
|---|---:|
| Rust | ~46 ms |
| Bun | ~46 ms |
| Python | ~47 ms |
| Go | ~50 ms |

**What it measures.** One realistic write: validating the input, hashing the
new password with bcrypt, and running an `UPDATE` in Postgres.

**Why these results.** All four are tied. bcrypt at cost 10 takes about
40 ms in every language, and in all four it runs in native code: Go's
`x/crypto`, Rust's `bcrypt` crate, Bun's built-in native version and Python's
Rust-based extension. When a request is dominated by a fixed-cost algorithm
or by the database, the language barely shows, which is why tests 1–3 leave
bcrypt and Postgres out. Rust took ~170 ms before `opt-level = 3`, because the
debug build ran bcrypt unoptimized.

## Benchmark caveats

`encore run` is dev mode, with a single Python process and tracing on for
every request. Use its numbers to compare the services with each other, not as
production figures. Production builds come from `encore build` (`dist`, `oci`
or `docker`).

`encore run` builds Rust with Cargo's `dev` profile, so `users-rust/Cargo.toml`
sets `opt-level = 3` for it. Without that setting, a debug build made
`PATCH {"password"}` take about 170 ms instead of about 46 ms.
