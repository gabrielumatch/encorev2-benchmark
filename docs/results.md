# Benchmark results in detail

The summary is in the [README](../README.md#results-at-a-glance). This page has every table, the latency percentiles, and why each result comes out the way it does. The raw numbers of every run are in `results/bench.db`.

## The benchmark endpoints

Each service has these endpoints besides its CRUD API. They skip bcrypt and
the database, so they show the language and its HTTP stack. Each one is in
its own file under `bench/` in the service (`src/bench/` in Rust):

| Endpoint            | What it does                                      | What it measures          |
|---------------------|---------------------------------------------------|---------------------------|
| `GET /<svc>/ping`   | `{"ok":true}`                                     | Cost of the HTTP stack alone |
| `GET /<svc>/json`   | Builds 1000 objects per request and serializes them (~87 KB) | Allocation and JSON encoding |
| `POST /<svc>/parse` | Decodes a JSON array of 1000 items (106 KB) into typed items, rejecting a wrong type or a missing field with 400 | JSON decoding and validation, the way the language usually does it |
| `GET /<svc>/cpu?n=N`| Counts primes up to N (default 50000, max 1000000) by trial division | Raw CPU work |
| `GET /<svc>/regex`  | Finds the e-mail addresses and timestamps in 100 KB of log text, built once at startup | The standard regex engine |
| `GET /<svc>/sort?n=N&algo=merge\|builtin` | Generates N numbers (default 10,000) and sorts them with a hand-written merge sort or the standard library's sort | Loops and array access, or the standard sort |
| `GET /<svc>/search?algo=linear\|binary\|hash` | Looks values up: a linear scan, a hand-written binary search, or the standard hash set | Simple loops, branches, or the standard hash set |
| `GET /<svc>/image?op=resize\|blur` | Builds a 320×240 RGB image from a formula, then resizes it to 200×150 (bilinear) with each language's usual image library, or applies a 3×3 box blur with integer math (by hand, or with numpy in Python) | resize: the ecosystem's image library; blur: tight loops over a byte array, or numpy's array operations |

Every service generates the same numbers with the same xorshift32 generator
and a fixed seed, the same log text and the same image pixels, so parse,
regex, sort, search and image return identical results everywhere. `bm parity`
checks them, including a dozen invalid `parse` bodies; for image it compares
a checksum and an FNV-1a hash of every output byte.

`parse` and `regex` use what a service in that language would use:

| Service | `parse` | `regex` |
|---|---|---|
| Go | `encoding/json` into a struct, then checks for missing fields | `regexp` |
| Bun | `JSON.parse`, then type checks by hand | `RegExp` (JavaScriptCore) |
| Node | `JSON.parse`, then type checks by hand | `RegExp` (V8's Irregexp) |
| Python | Pydantic, strict mode | `re` |
| Rust | `serde_json` into a struct | `regex` crate |

`resize` uses the image library a service in that language would use, all
with their bilinear filter:

| Service | Library | Runs on |
|---|---|---|
| Go | `golang.org/x/image/draw` (`BiLinear`) | the request's goroutine |
| Bun | `Bun.Image`, built in | Bun's worker threads |
| Node | `sharp` (libvips) | libvips's thread pool |
| Python | Pillow, on pixels built with numpy | a worker thread (`asyncio.to_thread`); Pillow releases the GIL |
| Rust | `image` crate (`imageops::resize`, `Triangle`) | the request's task |

Each library rounds differently, so `bm parity` compares resize by size only.
Only Bun pays an extra round trip: `Bun.Image` takes and returns encoded
images, so the service passes the pixels in as an uncompressed BMP and reads
them back from a PNG with compression 0. `blur` is the same algorithm in
every language and is compared byte for byte. It is hand-written everywhere
except Python, which builds the pixels and blurs them with numpy, the way
Python image code is written: a pixel loop in CPython takes about 200 ms
per request. The numpy version gives the same bytes; the service's tests
check it against the loop.

The CRUD tests work on the users API described in [crud.md](crud.md), the
same in every language, on each service's own Postgres database.

## How it was measured

Run 19 in `results/bench.db`, on 2026-12-09, on an Apple M5 Pro (18 cores,
48 GB) under `encore run`, Encore 2.0.6. `bm load` ran one service at a
time and one test at a time, each for **30 s** with 10 concurrent keep-alive
connections, after 50 warm-up requests. No request failed. The 85 tests made
28.5 million requests in all, from 137 (Python `image:blur`) to 3.1 million
(Rust `ping`).

- **Straight to each service's process.** `bm load` finds the port Encore
  gave each service (`ENCORE_LISTEN_ADDR`) and sends the load there. The app
  port (`localhost:4000`) is a proxy that forwards every request, and it hid
  a lot: on `ping`, Rust did 58,000 req/s through it and 103,000 straight to
  its process. `bm load --via app` still measures through the app port.
- **oha, an HTTP/1.1 client.** ApacheBench, used before, speaks HTTP/1.0,
  and Bun closes an HTTP/1.0 connection after each response: straight to
  Bun's process, every request paid for a new connection (32,000 req/s on
  `ping` against 61,000 with oha). The CRUD writes use bm's own client
  (`cli/loadgen`), because each request needs a different body or id.

Latencies are in milliseconds. `min` and `max` are the fastest and slowest
request, and `avg` is the mean. With 10 connections open, each latency
includes the time a request waits for its turn.

`% of fastest` is a service's req/s as a share of the fastest service on
that test: 50% means it handled half as many requests.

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
- **The load client shares the machine.** oha runs on the same 18 cores. On
  the lightest tests (Rust's `ping`, 103,000 req/s), part of the measured
  time is oha's own.
- **`max` is an outlier.** Over 30 s, the slowest request catches whatever
  else happened on the machine or in the runtime: a garbage collection, the
  OS scheduling another process, Encore writing traces. Compare services by
  p50 through p99.

### 1. HTTP overhead: `GET /ping`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 103,425 | 100% | 0.03 | 0.10 | 0.09 | 0.11 | 0.12 | 0.13 | 0.16 | 4.76 |
| Bun | 60,674 | 59% | 0.04 | 0.16 | 0.13 | 0.20 | 0.24 | 0.30 | 0.65 | 4.01 |
| Go | 42,066 | 41% | 0.05 | 0.24 | 0.23 | 0.30 | 0.37 | 0.43 | 0.56 | 2.16 |
| Node | 34,008 | 33% | 0.08 | 0.29 | 0.24 | 0.29 | 0.46 | 0.52 | 0.75 | 11.54 |
| Python | 27,161 | 26% | 0.17 | 0.37 | 0.34 | 0.39 | 0.48 | 0.56 | 0.78 | 2.91 |

**What it measures.** The response is `{"ok":true}`, so the request does
almost no work. What remains is the cost of the HTTP server: parsing the
request, routing it, Encore's tracing, and writing the response.

**Why these results.** Axum on Hyper (Rust) has a very lean HTTP path, and
with every core it does 1.7 times Bun's requests, with a p99 of 0.16 ms.
Without the proxy in between, Bun is clearly second: `Bun.serve` is native
code, and on one thread it answers more requests than Go's `net/http` does
on all 18 cores (60,674 against 42,066). Node uses the same model as Bun
but answers 44% fewer requests: `node:http` builds its request and response
objects, headers and streams in JavaScript. Python handles every request
with interpreted code (the ASGI layers, FastAPI's router and Starlette's
response objects), and still reaches 27,161 req/s, close to Node.

### 2. Serialization: `GET /json`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 22,444 | 100% | 0.27 | 0.44 | 0.43 | 0.49 | 0.54 | 0.58 | 0.65 | 26.04 |
| Go | 9,590 | 43% | 0.25 | 1.04 | 1.01 | 1.22 | 1.47 | 1.67 | 2.05 | 5.88 |
| Bun | 7,378 | 33% | 0.29 | 1.35 | 1.21 | 1.48 | 2.16 | 2.43 | 3.01 | 14.34 |
| Node | 5,615 | 25% | 0.77 | 1.78 | 1.56 | 1.73 | 2.97 | 3.13 | 3.54 | 10.11 |
| Python | 1,649 | 7% | 1.35 | 6.06 | 5.94 | 6.09 | 6.31 | 6.61 | 8.66 | 29.85 |

**What it measures.** Each request builds 1000 objects and serializes them
into about 87 KB of JSON. That is allocation plus JSON encoding, the everyday
work of an API.

**Why these results.** serde generates the serialization code for each type
at compile time, with no reflection and few allocations. That is why Rust
handles 2.3 times as many requests as Go, and its p99 (0.65 ms) is below
Go's p50. Go's `encoding/json` reads struct tags through reflection at
runtime, which costs more, and it allocates a lot, so the garbage collector
spreads its latencies. Bun builds the objects in JavaScriptCore's JIT and
serializes them with native `JSON.stringify`, on one thread, so requests
queue and its p90–p99 grow quickly. Node does the same work in V8, 24%
slower. Python creates 1000 dicts in interpreted code, then `json.dumps`
walks them object by object: 3 to 14 times slower than the others.

### 3. Decoding and validating: `POST /parse`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 18,456 | 100% | 0.32 | 0.54 | 0.53 | 0.59 | 0.66 | 0.70 | 0.79 | 46.50 |
| Bun | 5,375 | 29% | 0.73 | 1.86 | 1.60 | 1.95 | 2.93 | 3.34 | 4.03 | 40.58 |
| Go | 4,963 | 27% | 0.98 | 2.01 | 1.98 | 2.24 | 2.51 | 2.69 | 3.06 | 5.96 |
| Node | 3,767 | 20% | 1.08 | 2.65 | 2.36 | 2.54 | 4.56 | 4.70 | 5.11 | 16.87 |
| Python | 1,144 | 6% | 1.07 | 8.74 | 8.04 | 10.67 | 13.80 | 16.13 | 20.46 | 46.97 |

**What it measures.** Each request POSTs the same 106 KB JSON array of 1000
items (`id`, `name`, `email`, `active`, `score`, `tags`). The service decodes
it into typed items, rejects the whole body with 400 if any field is
missing or has the wrong type, and returns counts. That is the first thing
every API does with a request body.

**Why these results.**

- **Rust** decodes straight into its structs: serde's generated code checks
  each field's type as it reads it, with no intermediate tree. It is 3.4
  times Bun.
- **Bun is ahead of Go** (5,375 against 4,963 req/s), on one thread against
  Go's 18 cores. `JSON.parse` is native and fast in JavaScriptCore; the
  checks that follow are a few JIT-compiled comparisons per item. Go's
  `encoding/json` decodes through reflection, and the service decodes into
  pointer fields to tell a missing field from a zero, which likely adds
  allocations.
- **Node** runs the same code as Bun, 30% slower, about the gap `ping` and
  `json` already show between the two.
- **Python** validates with Pydantic, whose core is Rust (`pydantic-core`),
  so the decoding itself is native. What remains interpreted is FastAPI's
  request handling and building 1000 model objects, and it reaches 23% of
  Go.

### 4. Raw CPU: `GET /cpu?n=10000`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 70,934 | 100% | 0.08 | 0.14 | 0.14 | 0.15 | 0.17 | 0.19 | 0.22 | 3.04 |
| Go | 27,694 | 39% | 0.09 | 0.36 | 0.34 | 0.43 | 0.55 | 0.61 | 0.75 | 2.33 |
| Bun | 17,628 | 25% | 0.17 | 0.57 | 0.48 | 0.54 | 0.93 | 1.00 | 1.30 | 3.78 |
| Node | 10,620 | 15% | 0.11 | 0.94 | 0.83 | 0.93 | 1.52 | 1.66 | 1.93 | 4.95 |
| Python | 726 | 1% | 2.06 | 13.77 | 13.67 | 13.77 | 14.01 | 14.29 | 15.77 | 22.38 |

**What it measures.** Each request counts the primes up to 10,000 by trial
division, with the same loops and integer arithmetic in every language. No
I/O and no libraries: the language and its compiler or VM alone.

**Why these results.**

- **Rust and Go** compile to native code, and both spread requests over
  several cores. Rust's LLVM optimizes tight loops better than Go's
  compiler: 2.6 times Go's requests.
- **Bun** JIT-compiles the loop to native code too. Its fastest request
  (0.17 ms) takes twice Go's (0.09 ms), and all 10 connections share one
  core and queue behind each other.
- **Node** also JIT-compiles the loop, with V8, and also runs on one core,
  yet it handles 40% fewer requests than Bun. Part of that gap is the slower
  `node:http` layer measured in `ping`. The rest is how each engine compiled
  this loop: JavaScriptCore produced faster code for this integer-heavy loop
  than V8 did. That holds for this loop, not for JavaScript in general.
- **Python** interprets each operation (`%`, `*`, `+=`, comparisons) as a
  separate bytecode on generic integer objects. Its fastest request,
  2.06 ms, is roughly the cost of the computation itself. With one core
  under the GIL, the 10 connections queue, so a typical request waits about
  14 ms. That puts it 15 to 98 times behind the others in throughput.

### 5. Regular expressions: `GET /regex`

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 23,409 | 100% | 0.30 | 0.43 | 0.42 | 0.45 | 0.49 | 0.52 | 0.59 | 21.61 |
| Bun | 3,824 | 16% | 0.70 | 2.61 | 2.36 | 2.48 | 4.40 | 4.68 | 5.05 | 18.15 |
| Node | 2,460 | 11% | 0.79 | 4.06 | 3.56 | 3.88 | 6.85 | 7.05 | 7.90 | 27.58 |
| Go | 1,083 | 5% | 6.33 | 9.23 | 9.07 | 9.89 | 10.88 | 11.54 | 12.93 | 25.55 |
| Python | 540 | 2% | 2.63 | 18.51 | 18.45 | 18.66 | 18.95 | 19.23 | 20.10 | 23.53 |

**What it measures.** Each request scans the same 100 KB of log text twice,
for e-mail addresses (1,903 of them) and for timestamps (1,822), and sums
the offsets of the matches. The text is built once at startup, so the
request is the regex engine alone.

**Why these results.**

- **Rust's `regex` crate** compiles each pattern to a lazy DFA, never
  backtracks, and uses SIMD-accelerated literal search where a pattern
  allows it. On every core that gives 23,409 req/s, 6 times Bun.
- **Bun is 3.5 times Go**, on one thread against 18 cores. JavaScriptCore
  JIT-compiles each regular expression to machine code (YARR), and so does
  V8 for Node (Irregexp), 36% behind Bun. In a microbenchmark without HTTP,
  one scan took 0.19 ms in Bun, 0.31 ms in Node and 0.22 ms in Rust.
- **Go's `regexp`** guarantees linear time with an automaton simulation
  that is not compiled to machine code: the same scan took 4.0 ms, 20 times
  Bun. Go uses every core, which brings it to 28% of Bun's requests.
- **Python's `re`** is a backtracking engine written in C, on one core, at
  about half Go's requests.

### 6. Sorting: `GET /sort?algo=merge|builtin`

Each request generates 10,000 pseudo-random numbers and sorts them.

**Hand-written merge sort (`algo=merge`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 19,640 | 100% | 0.32 | 0.51 | 0.50 | 0.55 | 0.61 | 0.64 | 0.73 | 14.04 |
| Go | 11,898 | 61% | 0.34 | 0.84 | 0.81 | 0.95 | 1.12 | 1.22 | 1.42 | 16.07 |
| Bun | 2,165 | 11% | 1.01 | 4.62 | 4.14 | 4.50 | 7.65 | 8.28 | 9.08 | 13.27 |
| Node | 1,562 | 8% | 1.55 | 6.40 | 5.97 | 6.48 | 9.03 | 11.84 | 13.28 | 37.93 |
| Python | 148 | 1% | 7.33 | 67.75 | 67.14 | 67.98 | 69.13 | 70.80 | 76.90 | 101.73 |

**Standard library sort (`algo=builtin`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 43,167 | 100% | 0.14 | 0.23 | 0.23 | 0.25 | 0.28 | 0.30 | 0.34 | 2.28 |
| Go | 13,973 | 32% | 0.22 | 0.71 | 0.68 | 0.84 | 1.02 | 1.13 | 1.35 | 4.16 |
| Bun | 854 | 2% | 1.93 | 11.70 | 10.64 | 11.40 | 12.70 | 20.86 | 22.46 | 27.85 |
| Node | 742 | 2% | 2.03 | 13.48 | 12.06 | 12.85 | 22.32 | 23.99 | 26.06 | 109.59 |
| Python | 447 | 1% | 3.03 | 22.39 | 22.09 | 22.66 | 23.30 | 23.89 | 26.70 | 48.00 |

**What it measures.** `merge` is the same bottom-up merge sort, written by
hand in every language: about 130,000 comparisons and copies between two
arrays, with nothing from a library. `builtin` is what you would write in
practice: `sort_unstable` (Rust), `slices.Sort` (Go),
`Array.prototype.sort` with a numeric comparator (Bun, Node) and `list.sort`
(Python). Both include generating the numbers, which every request does.

**Why these results.**

- **Rust** compiles the loops to tight native code, and LLVM removes most
  array bounds checks. Its standard `sort_unstable`, a pdqsort specialized for
  `u32` at compile time, is 2.2 times as fast as its merge sort.
- **Go** also runs native code on several cores, but keeps more bounds checks
  and optimizes less, so it reaches 61% of Rust with the same algorithm. Its
  `slices.Sort` is only 17% faster than its own merge sort.
- **Bun and Node** compile the merge sort with their JIT, but the fastest
  request (1.0 to 1.6 ms against Go's 0.34 ms) shows the code is already
  several times slower before any queueing, and the 10 connections then
  share one core. Their built-in sort is *slower* than the hand-written one,
  2.5 times on Bun and 2.1 times on Node: `Array.prototype.sort` calls the
  comparator function `(a, b) => a - b` for every comparison, and that call
  costs more than the comparison itself.
- **Python** is the reverse. Its merge sort is interpreted, line by line,
  and comes last at 0.8% of Rust. Its `list.sort` is Timsort written in C,
  three times faster than its own merge sort. It stays last because the
  request still generates the 10,000 numbers in interpreted Python.

### 7. Searching: `GET /search?algo=linear|binary|hash`

| `algo` | Data, rebuilt on every request | Lookups |
|---|---|---|
| `linear` | 10,000 pseudo-random numbers | 100 values, half present, each found by scanning from the start |
| `binary` | The sorted list 0, 2, 4, … (100,000 items) | 10,000 pseudo-random values, with a hand-written binary search |
| `hash` | A standard hash set of 100,000 pseudo-random numbers | 10,000 pseudo-random values |

**Linear scan (`algo=linear`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 26,762 | 100% | 0.24 | 0.37 | 0.37 | 0.41 | 0.44 | 0.47 | 0.52 | 2.89 |
| Go | 14,894 | 56% | 0.29 | 0.67 | 0.65 | 0.77 | 0.90 | 0.99 | 1.18 | 3.03 |
| Node | 3,510 | 13% | 0.42 | 2.85 | 2.53 | 2.69 | 4.97 | 5.05 | 5.41 | 9.35 |
| Bun | 2,938 | 11% | 0.97 | 3.40 | 3.02 | 3.32 | 5.54 | 6.06 | 6.67 | 13.15 |
| Python | 116 | 0% | 9.32 | 86.06 | 85.36 | 86.15 | 87.55 | 90.37 | 103.38 | 111.72 |

**Binary search (`algo=binary`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 13,826 | 100% | 0.48 | 0.72 | 0.72 | 0.79 | 0.86 | 0.92 | 1.06 | 10.94 |
| Go | 8,256 | 60% | 0.60 | 1.21 | 1.17 | 1.37 | 1.57 | 1.69 | 1.96 | 17.11 |
| Node | 1,213 | 9% | 1.95 | 8.24 | 7.07 | 8.60 | 12.77 | 14.76 | 18.05 | 46.71 |
| Bun | 1,087 | 8% | 1.68 | 9.20 | 8.29 | 9.58 | 14.09 | 16.51 | 20.05 | 39.31 |
| Python | 94 | 1% | 11.59 | 106.64 | 104.75 | 108.04 | 113.73 | 118.43 | 132.44 | 145.30 |

**Standard hash set (`algo=hash`)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 6,715 | 100% | 1.08 | 1.49 | 1.49 | 1.60 | 1.75 | 1.87 | 2.14 | 4.54 |
| Go | 3,615 | 54% | 1.16 | 2.76 | 2.59 | 3.09 | 3.70 | 4.15 | 5.87 | 70.32 |
| Bun | 491 | 7% | 2.68 | 20.38 | 18.04 | 19.47 | 34.34 | 35.94 | 40.54 | 56.53 |
| Node | 337 | 5% | 3.52 | 29.67 | 26.82 | 29.62 | 41.05 | 52.13 | 57.95 | 139.38 |
| Python | 45 | 1% | 23.22 | 225.32 | 224.03 | 227.48 | 233.77 | 238.37 | 273.35 | 290.25 |

**What it measures.** `linear` is the simplest possible loop: about 750,000
comparisons per request. `binary` makes many small, unpredictable branches
(17 steps per lookup) and first builds a 100,000-item list. `hash` measures
the standard hash set: inserting 100,000 numbers, then 10,000 lookups. In
every case, building the data is part of the request.

**Why these results.**

- **Rust and Go** keep their lead in all three. In `hash`, Rust is still
  first with its default SipHash hasher, which resists hash-flooding attacks
  and is not the fastest one available.
- **Node beats Bun in `linear` and `binary`** (3,510 against 2,938, and
  1,213 against 1,087 req/s): tight loops over an array, which V8's
  optimizing compiler handles well. In `hash`, inserting 100,000 numbers
  into a `Set`, Bun does 46% more requests than Node.
- **Python** stays below 1% of Rust in all three. In `hash`, the set itself
  is implemented in C, but the request still runs 110,000 interpreted
  iterations to generate and insert the numbers, so each request takes at
  least 23 ms.

### 8. Images: `GET /image?op=resize|blur`

A 320×240 RGB image, built from a formula on every request, then resized to
200×150 with each language's usual library, or blurred with a 3×3 box blur,
hand-written except in Python (numpy). Python's rows are from run 22, after
the switch to numpy; the rest are from run 19.

**Resize, with the language's library**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 11,618 | 100% | 0.60 | 0.86 | 0.84 | 0.91 | 0.99 | 1.04 | 1.17 | 3.97 |
| Go | 5,437 | 47% | 0.84 | 1.84 | 1.76 | 2.06 | 2.40 | 2.61 | 3.06 | 27.32 |
| Bun | 2,483 | 21% | 2.28 | 4.03 | 3.54 | 3.97 | 6.58 | 7.17 | 8.09 | 33.32 |
| Node | 1,373 | 12% | 2.61 | 7.28 | 7.17 | 7.66 | 8.21 | 8.61 | 9.51 | 12.12 |
| Python | 197 | 2% | 14.18 | 50.77 | 49.49 | 53.10 | 55.58 | 58.20 | 64.06 | 85.84 |

**Blur, hand-written (numpy in Python)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 11,282 | 100% | 0.65 | 0.89 | 0.86 | 0.99 | 1.06 | 1.12 | 1.26 | 9.12 |
| Go | 2,594 | 23% | 2.82 | 3.85 | 3.79 | 4.02 | 4.32 | 4.51 | 4.90 | 9.71 |
| Node | 515 | 5% | 2.55 | 19.41 | 17.70 | 19.22 | 20.91 | 34.53 | 36.71 | 92.09 |
| Bun | 457 | 4% | 2.86 | 21.89 | 19.67 | 20.32 | 38.00 | 39.16 | 41.34 | 72.61 |
| Python | 79 | 1% | 12.02 | 126.07 | 125.13 | 129.05 | 135.98 | 139.59 | 164.03 | 215.03 |

**What it measures.** `blur` is about 2 million additions over a byte array
per request: the language and its compiler alone. `resize` is what a service
would really write: build the pixels, then call the ecosystem's image
library.

**Why these results.**

- **Blur:** Rust compiles the nine reads per byte to tight native code and
  removes most bounds checks; it is 4.3 times Go. Node beats Bun here for the
  same reason as in `search:linear`: in this kind of tight loop over a typed
  array, V8's optimizing compiler produces faster code than JavaScriptCore's.
  Running the same function 1,000 times without HTTP: Node 1.63 ms, Bun
  1.84 ms. Python does the blur with numpy: building the pixels, blurring
  and summing take under 1 ms. Most of its 13 ms per request (in a single
  thread) is the FNV-1a hash of the 230,400 output bytes, which stays a
  Python loop because each step depends on the one before. Written as a
  pixel loop, as in run 19, the blur took about 200 ms and Python did 5
  req/s.
- **Resize:** this image is small, so a library's fixed cost per call
  matters as much as its resampling speed. Rust's and Go's libraries run in
  the request's own thread, with nothing to set up. `sharp` sets up a libvips
  pipeline and hands the work to libvips's thread pool on every call; for a
  200×150 output that costs more than the arithmetic. In earlier 10 s runs,
  Node's hand-written resize did about 2,150 req/s, against about 1,225 with
  `sharp`. `Bun.Image` also works on another thread and adds a BMP-in,
  PNG-out round trip, yet it beats Bun's hand-written resize (about 1,730
  req/s): its native resize is fast enough to pay for the detour. Python
  builds the pixels with numpy and resizes with Pillow in about 1 ms; the
  rest of its 5 ms per request is the FNV-1a hash in a Python loop. Building
  the pixels in a Python loop, as in run 19, took about 20 ms, and Python did
  45 req/s.

### 9. CRUD on Postgres

The users API from [crud.md](crud.md), on each service's own Postgres
database. `bm load` first makes sure each database holds 100 users (the
same names everywhere), and deletes the users `crud:create` adds.

| Test | Request | Client |
|---|---|---|
| `crud:create` | `POST /users`, a new username on every request: bcrypt hash, `INSERT` | bm's loadgen |
| `crud:read` | `GET /users/{id}`, one of the seeded users | oha |
| `crud:list` | `GET /users`, the first 100 users by id (about 12 KB) | oha |
| `crud:update` | `PATCH /users/{id}` with a new username, no password; each connection renames its own user | bm's loadgen |
| `crud:delete` | `DELETE /users/{id}`, each id that `crud:create` made, once | bm's loadgen |

**Create (bcrypt, cost 10)**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Bun | 225 | 100% | 43.64 | 44.34 | 44.22 | 44.43 | 44.79 | 45.24 | 46.33 | 52.93 |
| Rust | 225 | 100% | 43.62 | 44.47 | 44.26 | 44.46 | 44.93 | 45.74 | 48.80 | 59.82 |
| Go | 204 | 90% | 47.15 | 48.98 | 48.84 | 49.18 | 49.58 | 50.09 | 52.47 | 71.55 |
| Python | 204 | 90% | 44.27 | 49.06 | 45.44 | 45.82 | 46.42 | 47.35 | 56.00 | 2054.33 |
| Node | 79 | 35% | 58.70 | 126.29 | 117.23 | 148.90 | 150.19 | 151.13 | 153.15 | 192.51 |

**Read one user**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 46,774 | 100% | 0.09 | 0.21 | 0.21 | 0.24 | 0.26 | 0.28 | 0.32 | 5.01 |
| Bun | 25,775 | 55% | 0.13 | 0.39 | 0.36 | 0.42 | 0.50 | 0.60 | 0.95 | 3.41 |
| Go | 18,414 | 39% | 0.13 | 0.49 | 0.45 | 0.54 | 0.65 | 0.72 | 0.87 | 1705.83 |
| Node | 16,515 | 35% | 0.19 | 0.60 | 0.53 | 0.63 | 0.82 | 1.01 | 1.77 | 22.70 |
| Python | 7,435 | 16% | 0.50 | 1.34 | 1.26 | 1.48 | 1.76 | 1.99 | 2.76 | 14.77 |

**List 100 users**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 28,350 | 100% | 0.20 | 0.35 | 0.35 | 0.38 | 0.42 | 0.44 | 0.50 | 2.84 |
| Go | 10,466 | 37% | 0.25 | 0.95 | 0.85 | 1.06 | 1.29 | 1.44 | 1.77 | 1705.21 |
| Bun | 3,044 | 11% | 2.60 | 3.28 | 3.17 | 3.47 | 3.72 | 3.92 | 4.55 | 20.06 |
| Node | 2,425 | 9% | 3.41 | 4.12 | 3.74 | 3.96 | 4.72 | 6.65 | 9.52 | 20.06 |
| Python | 447 | 2% | 18.17 | 22.35 | 21.67 | 22.69 | 24.64 | 27.01 | 33.18 | 72.64 |

**Rename a user**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 24,878 | 100% | 0.12 | 0.40 | 0.30 | 0.36 | 0.45 | 0.68 | 2.57 | 21.30 |
| Bun | 13,980 | 56% | 0.18 | 0.71 | 0.49 | 0.61 | 1.62 | 2.42 | 2.96 | 23.71 |
| Node | 11,192 | 45% | 0.27 | 0.89 | 0.68 | 0.87 | 1.66 | 2.46 | 3.05 | 19.89 |
| Go | 10,810 | 43% | 0.14 | 0.92 | 0.55 | 0.73 | 1.74 | 2.49 | 3.04 | 1705.63 |
| Python | 6,173 | 25% | 0.60 | 1.62 | 1.46 | 1.79 | 2.30 | 2.77 | 3.82 | 13.34 |

**Delete a user**

| Service | req/s | % of fastest | min | avg | p50 | p75 | p90 | p95 | p99 | max |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Rust | 35,138 | 100% | 0.14 | 0.28 | 0.27 | 0.31 | 0.35 | 0.39 | 0.56 | 1.31 |
| Bun | 20,154 | 57% | 0.21 | 0.49 | 0.46 | 0.54 | 0.64 | 0.75 | 1.22 | 2.12 |
| Go | 16,999 | 48% | 0.19 | 0.58 | 0.46 | 0.58 | 0.75 | 1.94 | 2.62 | 3.14 |
| Node | 15,073 | 43% | 0.30 | 0.66 | 0.57 | 0.65 | 0.76 | 0.94 | 2.59 | 3.05 |
| Python | 10,427 | 30% | 0.32 | 0.96 | 0.78 | 1.00 | 1.41 | 2.51 | 3.30 | 4.55 |

**Why these results.**

- **`crud:create` is bcrypt.** At cost 10, a hash takes about 40 ms in every
  language, and all five run it in native code off the request's thread:
  Go's `x/crypto`, Rust's `bcrypt` crate, Bun's built-in `Bun.password`,
  the native `bcrypt` package on Node and Python's Rust-based extension.
  With 10 connections each waiting about 44 ms, that caps everyone at about
  225 req/s. **Node** is the exception, at 79: its `bcrypt` package hashes
  on libuv's thread pool, which has 4 threads by default, so only 4 of the
  10 requests hash at a time and the others wait (its p50 is 117 ms).
  `UV_THREADPOOL_SIZE` raises that limit.
- **Reads, updates and deletes** are one small query each, so they measure
  the HTTP stack, Encore's Postgres driver and the database round trip.
  Rust leads by far: 46,774 reads per second, 1.8 times Bun. Bun is second
  on every one of them, ahead of Go, which repeats what `ping` showed.
- **`crud:list` returns 100 rows**, so turning rows into JSON objects
  matters again: Rust and Go, with typed rows and every core, are 9 and 3.4
  times Bun. Python builds 100 Pydantic models per request and does 447.
- **Go's `max` of 1.7 s** in `crud:read`, `crud:list` and `crud:update` is a
  stall of the whole process: every request in flight waits at the same
  moment, for a reply from Encore's runtime to its Postgres query. Under a
  sustained load it happens about once every 30 s and lasts 1.7, 10 or 60 s;
  the longer ones make a test fail. It happens on Encore 2.0.4 and 2.0.6,
  only in Go, and only with Postgres queries: Rust and Bun, on the same
  runtime, never stall, and Go's `ping` never does either. Go's p99 stays
  under 3.1 ms in its reads, lists, updates and deletes.

### 10. Memory: process RSS during the run

| Service | RSS, lowest to highest over the 17 tests |
|---|---:|
| Go | 80–135 MB |
| Python | 97–136 MB |
| Bun | 163–253 MB |
| Node | 254–549 MB |
| Rust | 102–1,978 MB |

**What it measures.** The resident memory of each service process right
after each of its tests.

**Why these results.** All five load Encore's native runtime, which likely
accounts for most of the baseline: Go and Rust, which usually need only a
few MB on their own, start at 80–100 MB here. The JavaScript runtimes each
add their engine, their JIT-compiled code and a garbage-collected heap that
grows under load; V8 lets Node's heap grow the most before a major
collection.

**Rust's 2 GB is not explained yet.** Rust grew from 102 MB after `ping` to
1.9 GB after `json` and `parse`, and fell back to about 530 MB by the end.
Through the app port, where it served fewer requests per second, the same
`json` test left it at 228 MB. It grows with the request rate, which
suggests something buffered per request (Encore's log reports its trace
export queue full in every service during these runs), rather than the
service's own code, which keeps nothing between requests.

### 11. Startup: build done to ready, from the `encore run` log

Measured earlier, on Encore 2.0.4:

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

## Caveats

`encore run` is dev mode, with a single Python process and tracing on for
every request. Use its numbers to compare the services with each other, not as
production figures. Production builds come from `encore build` (`dist`, `oci`
or `docker`).

`encore run` builds Rust with Cargo's `dev` profile, so `languages/rust/Cargo.toml`
sets `opt-level = 3` for it. Without that setting, a debug build made
`PATCH {"password"}` take about 170 ms instead of about 46 ms.
