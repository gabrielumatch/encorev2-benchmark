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
bench/load.sh                  # ~25 s: each service, each test, 2 s at concurrency 10
bench/load.sh users-go         # one service
CPU_N=100000 bench/load.sh     # heavier /cpu requests
```

`bench/load.sh` runs ApacheBench (`ab`, preinstalled on macOS) with keep-alive,
straight to each service on the app port, skipping the gateway. It also
reports each service process's resident memory after its run.

### Results

2026-12-09, Apple M5 Pro (18 cores, 48 GB), `encore run`, concurrency 10,
2 s per test, `/cpu?n=10000`:

| Service          | ping req/s | json req/s | cpu req/s | json p99 | cpu p99 | RSS after load |
|------------------|-----------:|-----------:|----------:|---------:|--------:|---------------:|
| users-rust       |     52,087 |     16,395 |    36,866 |   1 ms   |  1 ms   |  92 MB |
| users-go         |     34,870 |      7,391 |    24,601 |   3 ms   |  1 ms   |  83 MB |
| users-typescript |     42,612 |      7,478 |    15,328 |   3 ms   |  2 ms   | 170 MB |
| users-python     |     14,754 |      1,481 |       592 |  12 ms   | 27 ms   |  87 MB |

Startup after build, from the `encore run` log: TypeScript 0.11 s, Python
0.47 s, Go 0.52 s, Rust 0.58 s.

Every request goes through Encore's local app-port proxy, which also costs
time. With `ping` and with `cpu` at n=10000, that cost is a large part of what
is measured for Rust, Go and Bun, so the gaps between them look smaller than
they are. Python's `cpu` number is mostly Python itself: one process, with the
GIL. Raise `CPU_N` to make `/cpu` measure the language more and the proxy less.

## Benchmark caveats

`encore run` is dev mode, with a single Python process and tracing on for
every request. Use its numbers to compare the services with each other, not as
production figures. Production builds come from `encore build` (`dist`, `oci`
or `docker`).

`encore run` builds Rust with Cargo's `dev` profile, so `users-rust/Cargo.toml`
sets `opt-level = 3` for it. Without that setting, a debug build made
`PATCH {"password"}` take about 170 ms instead of about 46 ms.
