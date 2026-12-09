# Encore Cloud SDK application development

## Application model

Encore orchestrates infrastructure for ordinary application frameworks. Preserve
an existing application's framework, routes, dependency versions, and conventions.
Use the Cloud SDK for resources. Do not replace a framework app with Encore v1's
API framework or copy v1 code from old examples (`encore.app` without `.json`,
imports from `encore.dev/...` such as `encore.dev/api`).

The app root contains `encore.app.json` (HuJSON: comments and trailing commas
allowed). Every service directory contains `encore.service.json` (strict JSON).
Start a new `encore.service.json`, `encore.gateway.json` or `encore.frontend.json`
with `"$schema"` set to `https://encore.dev/schemas/service.schema.json`,
`gateway.schema.json` or `frontend.schema.json` there, for editors to check it.
A service declares `name`, `lang`, how it is built and run when its language's
defaults don't fit (its target, `dev`, `build`, `start`), and its `api`.
The language values are `go`, `typescript`, `python`, and `rust`.
Bind the server to `ENCORE_LISTEN_ADDR` supplied by Encore. Do not hardcode a
port and assume the gateway will find it. Keep existing startup/shutdown handling.

A service's `api` object has `specs` (what the service serves) and `expose` rules
(what gateways route to it). Exposure controls what a gateway routes, not who may
call an endpoint. Other services (and the local app port) can reach unexposed
endpoints too, so authenticate in handlers that require it.
Each `specs` entry has a `type`:
- `{"type":"http","prefix":"/web"}` forwards everything at or below the prefix
  to the service. `name` defaults to the last path segment and must be a valid
  identifier; set it explicitly for `/` or segments containing dashes or dots,
  e.g. `"name":"static_files"`.
- `{"type":"openapi","spec":"openapi.yaml"}`: every operation needs an
  `operationId`.
- `{"type":"grpc","protos":"proto"}` serves the gRPC services defined under that
  directory.
- `{"type":"graphql","schema":"schema.graphql"}` mounts at `/graphql`.
Each `expose` rule names its `gateway` and one of:
- `"path"`, a route template (such as `/users/{id}` or a trailing `{*rest}`):
  matching requests go to the service at the same path. An HTTP prefix `/web`
  uses `{"gateway":"api","path":"/web"}` and `{"gateway":"api","path":"/web/{*rest}"}`;
  a `/` prefix uses `{"gateway":"api","path":"/{*rest}"}`.
- `"src"` and `"dst"`, a rewrite: `{"gateway":"api","src":"/api/posts/{id}",
  "dst":"/posts/{id}"}`. `dst` can only reference parameters bound by `src`.
- `"grpc"`, fully qualified gRPC services or methods defined in the service's
  protos: `{"gateway":"api","grpc":["shop.v1.ProductService","shop.v1.OrderService.Get"]}`.
Two services routed at the same path on one gateway conflict (ENC0029). A spec
does not expose anything on its own; only expose rules route to it. Omit `api`
for a service whose main process serves nothing; `"api": false` means no main
process at all and is only for a service that runs nothing but workers.
Nothing can be exposed until a gateway is declared: `{"name":"api"}` in an
`encore.gateway.json` file, or a service's `gateway` section (below). Place the
file in its own directory or in a service's own directory, never inside or above a service's (ENC0020): with a service at the
app root, that leaves the app root itself. There is no default gateway, so
every rule must name its gateway. A gateway's own `expose` list accepts the same
rules, naming `service` instead of `gateway`. Gateway CORS lives under `cors`
(`allow_origins_with_credentials`, `allow_headers`, `expose_headers`); requests
without credentials are allowed from any origin, and `"cors": false` turns it off.
A browser's cross-origin write (not GET/HEAD/OPTIONS) gets 403 unless CORS allows
the origin with its credentials or `csrf.trusted_origins` or
`csrf.insecure_bypass_patterns` match (`"csrf": false` disables this).
For middleware (auth, rate limits, header changes), give a service a `gateway`
section instead: same keys except `name`, named after the service, which serves
nothing else. Middleware sees only public requests the gateway routes. Pass the
authenticated user downstream in a Request Context field, which services receive
through the SDK's tracing instrumentation or `reqctx` helpers; the service that
owns a record still decides who may act on it.
Names of services, gateways, and frontends share one namespace: lowercase
letters, digits, and hyphens.
List the services a service calls in `"clients":["billing"]` to generate typed
clients into its `encore_gen/` directory (`src/encore_gen/` in Rust);
`encore gen clients` regenerates them, and `encore run` keeps them current.
Clients cover typed specs (OpenAPI, gRPC, GraphQL, and the Encore API
framework); call an `http` prefix spec through the SDK's service client by name.

Background processes are the manifest's `workers` (the language section shows
the target key). A worker serves no HTTP but otherwise is the service, and a
subscription naming it is consumed there. Workers need no feature flag.

## Frontends

A static frontend (browser-only, such as a Vite SPA) is a directory with
`encore.frontend.json`: `{"name":"web","lang":"typescript","gateways":["api"]}`.
`encore run`, `encore build`, and `encore test` run its `dev`, `build`, and
`test` package scripts; it is served at `http://web.localhost:4000/`. A frontend
with server-side code (Next.js) is a service with `"frontend":{"gateways":["api"]}`.
Each listed gateway with typed-spec endpoints gets a Gateway Client in
`encore_gen/gateway/<gateway>.ts`. Install `@encore.dev/frontend` at the
version `encore version` prints and pass the URL Encore sets as
`ENCORE_GATEWAY_URL_<NAME>` (also with `VITE_`, `NEXT_PUBLIC_`, `PUBLIC_`,
`NUXT_PUBLIC_`, and `VUE_APP_` prefixes):

    import { Client } from "./encore_gen/gateway/api";
    export const client = new Client({ baseURL: import.meta.env.VITE_ENCORE_GATEWAY_URL_API });

It throws `APIError` for error responses (`GraphQLRequestError` and
`GraphQLSubscriptionError` for GraphQL errors). Listing a gateway also allows the
frontend's origins in its CORS. To host static frontends yourself,
`encore build dist --gateway-url api=<url>` writes `dist/frontends/<name>/` with
that URL built in (or use `--gateway-url-template`); with neither, the
variable is unset.

## WebSockets and shared room state

Expose the framework's WebSocket route through a gateway. The gateway forwards
the HTTP upgrade to the service. Put a browser frontend's gateway in its
`gateways` list so its origin can open authenticated connections. The gateway
checks the handshake's Origin against its CORS policy. It accepts its own host
and clients that omit Origin; a cross-origin handshake carrying cookies or an
Authorization header needs an origin allowed credentials. When gateway CORS is
disabled the service must check browser origins itself. Authenticate each
connection and authorize access to the requested room.

An open socket stays with the instance that accepted it. Other players in the
room, and clients that reconnect after deployment or a timeout, can reach
another instance. The manifest's `workers.<name>.instances: "one"` applies
only to that worker. HTTP services have no equivalent instance or affinity
setting. Have clients reconnect with backoff and resume from a state version.
Idle and request timeouts depend on the deployment and its load balancer.

For shared rooms, store a versioned snapshot in Postgres or a persistent Redis
database. Use a Redis pub/sub channel per room to fan out changes to connected
instances; subscribers can miss messages during a disconnect, so reload the
snapshot on reconnect. When one instance runs the room simulation, acquire a
time-limited lease and check its owner token atomically on renewal and state
writes so a previous owner cannot overwrite its successor's updates.

## Infrastructure and configuration

Declare resources at module/package scope with literal names and configuration
that Encore's static parser can discover. Import resource modules at startup.
Keep migrations in the configured directory (resolved relative to the file
declaring the database, without escaping that directory) using numbered SQL
migration files such as `1_create_users.up.sql`. Parameterize SQL; do not
interpolate user input.
Do not replace managed databases, buckets, or topics with process memory or files.
Use resource access references when passing resources to helpers, following the
installed SDK's API so Encore can infer permissions.

Pub/Sub is asynchronous and normally at-least-once. Make side effects idempotent
where required; do not assume delivery order without an ordered topic/key. Inspect
the language's message wrapper rather than treating it as the raw payload.
A subscription's max attempts count deliveries before dead-lettering; on GCP
the minimum is 5, so a lower value still retries there.
Validate untrusted inputs using the application's framework or explicit decoders;
type annotations alone do not validate incoming data.

Secret values belong in gitignored `secrets.user.toml` at the app root;
`encore secret set` reads a value from stdin. For a service's own secret, use
`encore secret set <service>.<Name>`; its TOML entry belongs in the
service's table, `[<service>]`. Shared and global secrets use `[shared]`. Never
commit secret values.
Tests read placeholder values from the committed `secrets.test.toml` (same format),
overridden per machine by gitignored `secrets.test.user.toml`; a secret in
neither gets the value a run would. Never put real credentials in the committed file.
Where a secret is declared, document what it is, who issues it, and how to rotate
it using the SDK's `description` option (or a doc comment in Go, TypeScript, and
Rust). This description is shown wherever the secret is managed.
Config values live in `<name>.config.toml` or `.json` beside the declaring
service manifest, or beside the app manifest for shared and global config.
Overlays are `<name>.<type>.config.toml` for an environment type (`local`,
`test`, `development`, `preview`, `production`) and `<name>.@<envname>.config.toml`
for a single named environment; developer overrides use `<name>.user.config.toml`.
Use `encore config set` to change a value.
Do not edit generated `.encore/` or `encore_gen/` files.

## Verify changes

Run the app with `encore run`; this supplies runtime configuration and provisions
local resources. Locally, a single app port (4000 by default) serves components
by name: `http://localhost:4000/<name>/<path>` (or
`http://<name>.localhost:4000/<path>`) reaches either a gateway (exposed routes
only) or a service (all endpoints, exposed or not). A service-hosted gateway is
the `<name>.localhost` form; the path form reaches its service. `/` lists them.
The app port has no authentication; keep it on loopback, as it is by default.
Use `encore debug meta --format json` to inspect discovery.
`encore check` boots a fresh instance and accepts a request spec on stdin, e.g.:

    curl /health -fsS

Each line is a curl command with a URL relative to the app's single gateway. A
status of 400 or above fails the command; add `--no-fail` where an error status
is expected. A successful curl exit alone does not prove response correctness:
check status, body, and side effects.
Run tests with `encore test` (`--services orders` for a subset,
`--services 'kind(suite)'` for system tests). Each test gets its own database,
bucket, and Redis namespace; in a service's tests other services answer 501 and
publishes are recorded, not delivered (helpers below).
For a full restart, use `encore run new`. Exiting `encore run` detaches and
leaves the session running (`encore run stop` stops it). Locally, a cron job runs
on schedule while a session is active only if it is configured to run locally
(the MCP `cron_set` tool overrides this per checkout). Trigger a cron job
manually with `encore cron trigger <name>` or by calling its POST handler.
Inspect emitted counters with `encore metrics get <service>.<metric> --since 5m`.
Use bounded polling for asynchronous effects, and test error paths and existing
routes as well as the new behavior. Report commands actually run and any blockers.

Use the APIs below for routine setup. For an unresolved signature or error,
search the installed package for that symbol and read its declaration/example;
avoid dumping whole SDK modules or surveying unrelated resources. Batch
independent lookups, then implement and verify. The installed SDK takes precedence
if its version differs from these examples. Use `<command> --help` for unfamiliar
CLI flags. `encore mcp` (stdio) serves local and Encore Cloud tools; no separate
Cloud MCP is needed. Show the user an authorization link a Cloud call returns,
then retry; `encore mcp login` grants or changes Cloud access. Use MCP tools only
if connected.
For depth on middleware, workers, frontends, testing, policies, deploys, or
migrating from Encore v1, see Encore's skills (`npx skills add encoredev/skills`).
Encore records infrastructure telemetry through its own providers; run/start also
make its tracer provider and propagator OpenTelemetry's globals (see below).

## Go

Use the module `sdk.encore.dev/v2` and the Go version declared in the app's `go.mod`.
Keep `net/http` or the application's chosen router. A Go service needs no build
or run settings: Encore builds and runs the `main` package in the service
directory, or the one named by `"package"` (e.g. `"package":"./cmd/api"`). Run `gofmt`.

### Serving and shutdown

End `main` with `err := encore.Run(mux)` (`encore "sdk.encore.dev/v2"`). It
listens on the assigned address, starts subscriptions, traces requests, drains on
shutdown, and returns once shutdown completes. `encore.Run(nil)` runs a process
with no HTTP server. Pass chi, gin,
or echo routers to `encore.Run` too, naming spans from their middleware with
`tracing.SetRoute(ctx, "/orders/{id}")` (a route template, never a raw path).
To keep an existing `http.Server`:

    func main() {
        defer shutdown.Exit() // waits for drains, closes infrastructure, exits
        srv := &http.Server{Addr: os.Getenv("ENCORE_LISTEN_ADDR"), Handler: tracing.Middleware(mux)}
        shutdown.OnShutdown(srv.Shutdown)
        encore.Start() // starts Pub/Sub subscriptions
        if err := srv.ListenAndServe(); !errors.Is(err, http.ErrServerClosed) {
            panic(err) // Exit completes shutdown and exits with status 2
        }
    }

Subscriptions start with `encore.Run`, `gateway.Serve`, or
`encore.Start()`, and only in packages `main` imports. Background loops stop on
`<-shutdown.Started()` and pass `shutdown.DrainContext()` to work that must
finish. Use `http.ResponseController` for flush, hijack, and deadlines.

### Telemetry

Log with `slog.InfoContext(ctx, "order placed", "order_id", id)`. Add spans
with `sdk.encore.dev/v2/tracing` and pass the returned context on:

    ctx, span := tracing.Start(ctx, "place_order")
    defer span.End()
    span.SetAttributes(tracing.String("order.id", id)) // span.RecordError(err) on failure

Declare metrics (`sdk.encore.dev/v2/metrics`) at package scope; the doc comment
is the description. `NewCounter[uint64]` (`Increment(ctx)`), `NewUpDownCounter`,
`NewGauge[int64]` (`Set`), and `NewHistogram` (`Record`) each have a group form:
`latency.With(Outcome{Status: 201}).Record(ctx, secs)`; keep labels low-cardinality.
Pass metrics to helpers with `.Ref()`. `Run`/`Start` make `tracing.TracerProvider()`
and `tracing.Propagator()` OTel's globals unless already set; OTel metrics take
`metrics.MeterProvider()`.

### Databases and buckets

Declare Postgres (`storage/postgres`) with
`var db = postgres.NewDatabase("orders", postgres.DatabaseConfig{Migrations: "./migrations"})`.
Use `db.Exec`, `db.Query` (`defer rows.Close()`, check `rows.Err()`), and
`db.QueryRow(ctx, sql, args...).Scan(...)` with `$1`, `$2` parameters. A missing
row is `errors.Is(err, postgres.ErrNoRows)`; constraint errors are
`postgres.ErrCode(err) == sqlerr.UniqueViolation` (`storage/postgres/sqlerr`).
Transactions use `tx, err := db.Begin(ctx)`, `defer tx.Rollback()`, and
`tx.Commit()`. Never pass or alias a `*postgres.Database` (ENC0034): pass
helpers `db.Read()` or `db.Write()`.

ClickHouse (`storage/clickhouse`) is for analytical data such as events:
`clickhouse.NewDatabase("events", clickhouse.DatabaseConfig{Migrations: "./migrations"})`.
Parameters are typed in the SQL and passed by name, never positionally:

    rows, err := events.Read().Query(ctx,
        "SELECT path, count() FROM views WHERE user_id = {user:UInt64} GROUP BY path",
        clickhouse.Param("user", id), clickhouse.Settings{"max_threads": 4})

Bulk-insert with `events.Insert(ctx, "views", rows)` (structs tagged
`ch:"column"`). There are no transactions.

Declare a bucket with `objects.NewBucket("uploads", objects.BucketConfig{})`
(`storage/objects`). `uploads.Upload(ctx, key)` returns a writer: write, check
`Close()`, and call `Abort(err)` on failure. `uploads.Download(ctx, key)` returns
at once; `r.Err()` waits for the provider (missing is
`errors.Is(err, objects.ErrObjectNotFound)`); read, then close. Pass helpers `objects.BucketRef[objects.Uploader](uploads)` (or `Downloader`, ...).

### Pub/Sub

    var Orders = pubsub.NewTopic[*OrderPlaced]("orders-placed", pubsub.TopicConfig{})
    var SendReceipt = pubsub.NewSubscription(Orders, "send-receipt", pubsub.SubscriptionConfig[*OrderPlaced]{
        Handler:     sendReceipt, // func(ctx context.Context, msg pubsub.Message[*OrderPlaced]) error
        MaxAttempts: 10,          // deliveries before dead-lettering; default 100
        Filter:      `attrs.region == "eu"`,
    })
    _, err := Orders.Publish(ctx, &OrderPlaced{ID: id}, pubsub.Attributes{"region": "eu"})

Names are kebab-case literals. The payload is `msg.Data`; deduplicate on
`msg.ID` or a business key. Return nil only once the work is done; an error or
panic retries with `MinBackoff`/`MaxBackoff`, then dead-letters the message
(redeliver locally with `encore pubsub release <topic> <sub>`). Other options:
`AckDeadline`, `MaxConcurrency`, `Worker`. Filters read attributes, never `Data`.
For ordering use `NewOrderedTopic[T]` and `Publish(ctx, msg, orderingKey)`.
Pass helpers `pubsub.TopicRef[pubsub.Publisher[T]](Orders)`; other services use
`pubsub.Named[T]("orders-placed")`.

### Other resources (under `sdk.encore.dev/v2`)

| Resource / package | Package-scope declaration | Use |
|---|---|---|
| Redis / `storage/redis` | `var cache = redis.NewDatabase("cache", redis.DatabaseConfig{})` | `cache.String.Set(ctx, key, v)`; `SetEx(ctx, key, v, secs)`; `cache.String.Get(ctx, key).Text()`; `cache.Generic.Del(ctx, key)` |
| Secret / `secrets` | `var key = secrets.New[string]("ApiKey")` | `key.Value()`; unset reads `""` locally and panics when deployed |
| Config / `config` | `var settings = config.New[Settings]("settings")` | `settings.Get()` (read-only); `settings.OnChange(fn)` |
| Cron / `cron` | `var cleanup = cron.NewJob("cleanup", cron.JobConfig{Path: "/internal/cleanup", Every: cron.Hour})` | `mux.HandleFunc("POST "+cleanup.Path, h)`; `encore cron trigger cleanup` |

Redis missing reads return `redis.ErrNil`; `Persistent: true` disables
eviction; helpers take `cache.Read()` or `cache.Write()`. Write `JobConfig`
values inline (`Every` must divide 24h, or set `Schedule: "0 3 * * *"`); add
`RunIn: cron.RunIn{Local: true}` to schedule under `encore run`, and
deduplicate on `r.Header.Get(cron.IdempotencyKeyHeader)`. Config, secrets, and
metrics belong to their declaring service; `secrets.Config{Scope: secrets.Shared}` or
`config.Options{Scope: config.Shared}` shares one value with the services that
read it, `Global` with every service. A config field is required unless it is a
pointer, has `omitempty`, or is tagged `config:"optional"`; keys match the
`json` tag exactly. Use `config.Duration` for `"30s"` values.

### Calling services, frontends, and gateways

Call another service through `sdk.encore.dev/v2/clients` so trace and Request
Context propagate: `var billing = clients.NewServiceClient("billing")`, then
`billing.Get(ctx, "/invoices")` (also `Post`, `Put`, `Patch`, `Delete`, `Do`).
For a custom `http.Client`, set `Transport: clients.Transport(nil)`. Look up
URLs with `sdk.encore.dev/v2/env`: `env.Service("billing").URL`,
`env.Frontend("web").URL`, and `env.Gateway("api").URL` (a `*url.URL`; gateways
and frontends also have `Origins`); app metadata is `env.AppMeta()`. Pass names
as string literals directly to these calls (ENC0038). For a goroutine that
outlives the request, pass `context.WithoutCancel(ctx)`. Each service in
`"clients"` gets a package per API at `<service dir>/encore_gen/clients/<service><api>`:

    user, err := catalogopenapi.GetUser(ctx, &catalogopenapi.GetUserInput{ID: 1},
        clients.WithTimeout(time.Second))
    if clients.Code(err) == clients.NotFound { /* ... */ }

Translate a `*clients.CallError` before returning it; its code is the upstream call's.

### Request Context and gateway middleware

    var CurrentUser = reqctx.NewField[User]("user", reqctx.FieldConfig{})

Declare each field once (kebab-case name); elsewhere use `reqctx.Named[User]("user")`.
Read with `u, ok := CurrentUser.Get(r.Context())`; set for downstream calls with
`ctx = CurrentUser.With(ctx, u)`. `PubSub: true` carries it to subscribers, so set it
only when they need the value and keep the value small (an id, a few claims);
never set `Trace: true` on secrets. To authenticate at the edge, give a service
`"gateway": {}` in its manifest (no `api` or cron jobs) and end its `main` with
`gateway.Serve(authenticate)` (`sdk.encore.dev/v2/gateway`):

    var authenticate = &gateway.Middleware{
        Name:  "authenticate",
        Match: gateway.PathPrefix("/api"),
        OnRequest: func(ctx context.Context, req *gateway.Request) error {
            u, err := verify(ctx, req.Header("Authorization"))
            if err != nil {
                return gateway.Reject(gateway.Unauthenticated, "invalid token")
            }
            return gateway.Set(req, auth.CurrentUser, u)
        },
    }

Other hooks: `OnResponse`, `OnComplete` (async, for logging and metering).
Middleware sees only public gateway traffic, so services still check `ok`.

### Workers and tests

Declare a worker as `"workers": {"fulfillment": {"package": "./cmd/fulfillment"}}`
(`"instances": "one"` for a best-effort single copy). Set `Worker: "fulfillment"`
on its subscriptions; its `main` imports their package and calls `encore.Run(nil)`,
or runs a loop as above. Cron jobs can't target a worker; publish a message instead.

Start each test with `ctx := encoretest.Begin(t)` (`sdk.encore.dev/v2/encoretest`)
and pass `ctx` everywhere: the test gets its own migrated databases, Redis, and
buckets, so `t.Parallel()` is safe. Publishing only records messages; check
`encoretest.Published(ctx, Orders)` and run handlers with
`encoretest.Deliver(ctx, SendReceipt)`. Override values with
`encoretest.SetSecret(t, key, "x")` and `encoretest.SetConfig(t, settings, v)`;
seed data with `encoretest.NewFixture` and `encoretest.WithFixture`. Unit tests
get 501 from other services; fake them with `clients.NewCallError`. Put
cross-service flows in a system test: a directory with `encore.systest.json`
(`{"lang":"go"}`) whose tests call services for real and wait with
`system.Settled(ctx)` (`encoretest/system`) before asserting.

### Encore API Framework

A Go service can instead declare `"type": "encore-api"` and declare a single
package-level `api.Service[S]` (or `api.Stateless`) tree anywhere in the
service's directory subtree (`framework.encore.dev/v2/api`), binding typed
handlers with `api.Handler`, `api.NoReq`, `api.NoResp`, `api.Void`, `api.Raw`,
or `api.HandleStream*` (and `api.Func*` for stateless functions). Request fields
bind with `path:"id"`, `query:"q"`, `header:"X"`, and `cookie:"c"` tags; a
request's `Validate() error` runs after decoding. Return
`&errs.Error{Code: errs.NotFound, Message: "..."}` (`framework.encore.dev/v2/errs`);
other errors become 500. Route options (`Expose`, key-value `Tags`, `Sensitive`,
`BodyLimit`, `Use`) inherit down `Service -> Group -> Route`, and subpackage
groups compose with `api.Sub`. In `main`, call `encore.Run(API.Bind(svc))` (or
attach global/targeted middleware with `srv.Use` / `srv.UseFor`). Callers use
the generated package `<service>api`.

## TypeScript

### Encore API Framework

A service can declare `"type": "encore-api"` in `encore.service.json` and export
typed endpoints with `api` from `@encore.dev/framework` (installed beside
`@encore.dev/sdk`). Encore generates the entry point; `encore run` runs it with
Bun, so Bun must be installed.

    import { api, APIError, type Header, type Query, type Min } from "@encore.dev/framework";
    interface GetParams { id: number; locale?: Header<"Accept-Language">; limit?: Query<number> & Min<1> }
    export const get = api({ method: "GET", path: "/users/:id" },
      async (p: GetParams): Promise<User> => {
        const user = await find(p.id);
        if (!user) throw APIError.notFound("no such user");
        return user;
      });

Paths take `:id`, `{id}` or a trailing `*rest`. Requests are validated against
the parameter type and markers (`Cookie`, `MaxLen`, `IsEmail`, ...); invalid
input gets 400, and a thrown error other than `APIError` becomes 500.
`api.raw` takes Node's `(req, resp)`; `api.streamIn`, `api.streamOut` and
`api.streamInOut` declare WebSocket streams. `expose: true` is refused
(ENC0028): add each path to the manifest's `api.expose`. Middleware is
`export default new Service({ middlewares: [middleware(async (req, next) => next(req))] })`
in the service's `index.ts`. There are no auth handlers: authenticate in
gateway middleware and read a Request Context field. A service listing this one
in `clients` calls `await users.api.get(1)` from `./encore_gen/clients/index.js`.

### Services on their own framework

Install `@encore.dev/sdk`. Keep the app's HTTP framework, validation, error
handling, runtime, package manager, lockfile, and scripts. Start the service with
`"entry":"src/server.ts"` (run with `node`, or `"runtime":"bun"`; the release
build bundles it), `"dev":{"script":"start"}` (a `package.json` script), or
`"dev":{"cmd":["bun","run","start"]}`. Load the SDK with `import`, never
`require()` (ENC0046).

Serve an Express, `node:http`, `connectNodeAdapter`, Hono, or Elysia app with
`await run(app)` (`@encore.dev/sdk`): it listens, traces requests, starts
subscriptions, and drains on shutdown. With your own server, wrap it with
`instrumentHTTP` (`createServer(instrumentHTTP(app))` from `tracing/node`,
`instrumentHTTP(app.fetch)` from `tracing`) and `await start()` after importing
resources. Context then follows `await`, timers, and callbacks. From `shutdown`,
use `onShutdown(() => ...)` to drain the server, `waitUntil(promise)` or
`using _ = hold()` to delay shutdown for detached work, and `signal` to stop
loops. Log with `log.info("msg", { key })` and `log.error(err, "msg")`
(`import log from "@encore.dev/sdk/log"`); `span(name, async current => ...)`
from `tracing` records a span. `run`/`start` make Encore's OTel globals unless
already set; OTel metrics take `meterProvider()`.

### Resources

    import { Database } from "@encore.dev/sdk/storage/postgres";
    const db = new Database("orders", { migrations: "./migrations" });
    await db.queryRow`SELECT name FROM users WHERE id = ${id}`;
    await db.exec`INSERT INTO users (name) VALUES (${name})`;

Tagged templates bind values; do not build SQL strings from request input.
`queryRow` returns `null` for no row and throws `TooManyRowsError` for several;
`queryAll` returns an array. Use `await using tx = await db.begin()` and commit
explicitly; disposal rolls back an uncommitted transaction. Failures throw
`DatabaseError` (`err.code === ErrorCode.UniqueViolation`). For an ORM, pass
`db.connectionString` and set `migrations: { path: "./drizzle", source: "drizzle" }`
(or `"prisma"`). Query type arguments do not convert runtime values; BYTEA
arrives as `ArrayBuffer`, so use `Buffer.from(value)` before Buffer methods.

ClickHouse (`Database` and `typed` from `storage/clickhouse`) is for analytics:

    const events = new Database("events", { migrations: "./migrations" });
    await events.insert("events", [{ id: 1, name: "signup", at: new Date() }]);
    const rows = await events.read().queryAll`SELECT name FROM events WHERE at > ${since}`;

`${value}` binds with an inferred type (integer `Int64`, `Date`
`DateTime64(6, 'UTC')`); `typed(id, "UUID")` sets one. No transactions or
sessions: pass `{ settings }` per call and batch inserts. Rows decode `Decimal`
and `Date` as strings. A failed migration leaves the version dirty; use
`IF NOT EXISTS`.

Pub/Sub uses `Topic`, `OrderedTopic`, and `Subscription` from `@encore.dev/sdk/pubsub`:

    export const signups = new Topic<{ id: string }>("signups");
    await signups.publish({ id }, { region: "eu" }); // attributes optional
    export const welcome = new Subscription(signups, "welcome", {
      handler: async msg => { await sendWelcome(msg.data.id); }, // throw to retry
      retryPolicy: { minBackoff: "10s", maxBackoff: "10m", maxAttempts: 20 },
      filter: `attrs.region == "eu"`,
    });

Subscriptions start once the entry calls `run()` or `start()`; import their
modules there.
`msg.data` is decoded JSON (`rawData` holds bytes). Use `decode` for runtime
validation, or `encoding: "raw"` for bytes. After `maxAttempts` deliveries
(1-100, default 100) a message is dead-lettered. `filter` is a CEL subset (`==`,
`!=`, `in [...]`, `.startsWith()`, `has()`, `&&`, `||`, `!`), not the older
`and`/`not` syntax. `worker: "name"` hands the subscription to a worker.
`OrderedTopic.publish(msg, key)` needs a non-empty key; `publishBatch` takes up
to 1000 messages. Write options as `key: value`; the parser rejects shorthand
(`{ handler }`) and methods (`decode(data) { ... }`). Await publishing and
other async calls.

Common declarations (module-scope; import paths below are under `@encore.dev/sdk`):

| Export / path | Declaration | Use |
|---|---|---|
| `Database` / `storage/redis` | `const cache = new Database("cache")`; `{ persistent: true }` if data must not be evicted | Command groups below |
| `secret` / `config` | `const apiKey = secret("ApiKey")` | `apiKey()` returns the string; unset, it is `""` locally and throws elsewhere |
| `config` / `config` | `const settings = config<Settings>("settings")` | `settings()` where used (values hot-reload); `Settings` is an interface/type |
| `Counter`, `Histogram`, `Gauge`, `CounterGroup` / `metrics` | `const reqs = new CounterGroup<{ status: number }>("requests_total")` | `reqs.with({ status: 200 }).increment()` is synchronous |
| `CronJob` / `cron` | `new CronJob("cleanup", { path: "/internal/cleanup", every: "1h", runIn: { local: true } })` | Register `POST /internal/cleanup` on the framework; `every` or `schedule` |
| `Field` / `reqctx` | `export const currentUser = new Field<User>("user")` | `currentUser.get()` (or `undefined`); `currentUser.with(value, fn)`; `{ pubsub: true }` copies it onto published messages, so keep it to an id and a few claims |

Config, secrets, and metrics belong to their declaring service. Pass
`{ scope: "shared" }` for an app-wide value shared only with services that use
it, or `{ scope: "global" }` for every service. Read secrets and configs inside
functions, not at module load.

`new Bucket("files", { public: true })` from `storage/objects` uses
`await bucket.upload(key, buffer)` and `await (await bucket.download(key)).bytes()`
(or `.stream()`); catch `ObjectNotFound` for missing reads. `signedUploadUrl(key,
{ ttl })` and `signedDownloadUrl` give browser URLs; `publicUrl(key)` needs
`public: true`. Redis's `Database` exposes command groups:
`await cache.string.set(key, value)`, `cache.string.setEx(key, value, seconds)`,
`await cache.string.get(key).text()` (string or null), and
`await cache.generic.del(key)`, not another Redis client's API.

Use a resource only by calling its methods directly. To pass one to a helper,
pass a handle: `db.read()`/`db.write()`, `bucket.ref<Uploader>()`,
`topic.ref<Publisher<T>>()`, `metric.ref()`, or a secret's value.
`Database.named("orders")`, `Bucket.named(...)` and `Topic.named<T>(...)` bind
resources declared elsewhere.

### Calls, gateways and frontends

Call other services through `@encore.dev/sdk/clients`, not a plain `fetch`, so
trace and Request Context propagate. Pass a string literal directly to
`serviceClient` inside a service (ENC0038):
`const billing = serviceClient("billing")`, then
`await billing.fetch("/invoices")`. Each service listed in `clients` gets typed
clients in `encore_gen/clients/`, one module per API entry:

    import { catalog } from "./encore_gen/clients/index.js";
    const user = await catalog.openapi.getUser(1);

A failed generated call throws `CallError` (`err.code === "not_found"`);
`unlessNotFound(call)` returns `undefined` instead. gRPC clients need
`@bufbuild/protobuf`, `@connectrpc/connect`, and `@connectrpc/connect-node`;
messages are protobuf-es schemas in `encore_gen/protos/<proto path>_pb.ts`.
`gateway("api")` and `frontend("web")` from `@encore.dev/sdk/env` describe a
gateway or frontend (`name`, `url`, `origins`); their `url` is the public base
URL for callbacks and links. `service("billing").url` is a service's internal
base URL.

A service whose manifest has a `"gateway": {}` section hosts a gateway with
middleware and serves nothing else:

    import * as gateway from "@encore.dev/sdk/gateway";
    class Auth implements gateway.Middleware {
      match = gateway.match.pathPrefix("/api");
      async onRequest(req: gateway.Request) {
        const user = await verify(req.header("authorization"), req.signal);
        if (!user) return gateway.reject(gateway.ErrCode.Unauthenticated, "invalid token");
        req.set(currentUser, user); // Request Context for downstream services
      }
    }
    await gateway.serve(new Auth());

Middleware sees only public requests the gateway routes, not service calls or
Pub/Sub; set `onError: "failOpen"` only on non-critical middleware.

### Workers and tests

A worker (`"workers": { "fulfil": { "entry": "fulfil.ts" } }`) serves no HTTP.
Its entry imports the subscriptions it consumes (each with `worker: "fulfil"`)
and calls `await run()`, or `await start()` and a loop under
`using _ = shutdown.hold()` that stops on `shutdown.signal`; not the main server.

Add the runner adapter so each test gets isolated resources: Vitest
`test.setupFiles: ["@encore.dev/sdk/testing/vitest"]`, Jest `setupFilesAfterEnv`
or Bun `[test] preload` with `testing/jest` or `testing/bun`, or
`import "@encore.dev/sdk/testing/node"` atop each `node:test` file. Using a
resource at module load or in `beforeAll` throws; seed in the test, in
`beforeEach`, or with a fixture. From `@encore.dev/sdk/testing`:

    useFixture(fixture("users.seeded", async () => { await db.exec`...`; })); // file or describe scope
    test("signup", async () => {
      await signups.publish({ id: "u1" }, { region: "eu" });
      expect(published(signups)).toHaveLength(1); // recorded, not delivered
      expect(await deliver(welcome)).toBe(1);     // runs the handler
      setSecret(apiKey, "test"); setConfig(settings, { ... }); // this test only
    });

Wrap concurrent tests in `scoped(fn)`. Other services are not running in a
service test (calls get 501), so mock them. A directory with
`encore.systest.json` holds system tests against the whole app: call services
with `serviceClient(...)`, then `await system.settled()` before asserting.

## Python

The distribution is `encore-dev`; imports use `encore`. Keep FastAPI, Django,
Flask, or the application's existing framework. Respect `pyproject.toml` and the
lockfile. The service manifest uses `"lang":"python"`. Without a `module`
setting, Encore runs `main.py` (else `app.py`) from the service directory using
the tool matching the local lockfile (`uv.lock` runs `uv sync` followed by
`uv run --no-sync main.py`; Poetry, Pipenv, and PDM run similarly without
installing packages; with no lockfile, `python3` is used). Set
`"module":"app.server"` to run `python -m app.server` instead. If the lockfile
lives in a parent directory, configure an explicit command for `encore run`:

    "dev": {"cmd": ["uv", "run", "python", "main.py"]}

This command also runs from the service directory; `dev.cmd` is a list of
arguments, and there is no `run` or `dev.command` field. Verify the actual HTTP
response after startup; discovering a service does not prove its Python imports
succeed. Run scripts that import app modules (seeds, `manage.py migrate`)
through Encore: `encore exec uv run python seed.py`.

Declare resources at module scope, assigned to a variable, with literal
arguments. Bind another service's resource by name at module scope
(`postgres.Database.named("orders")`, likewise `objects.Bucket`,
`redis.Database`, `pubsub.Topic`); do not import another service's modules.

    from encore.storage import postgres, objects
    db = postgres.Database("orders", migrations="./migrations")
    uploads = objects.Bucket("uploads")

Query with `await db.query("SELECT name FROM users WHERE id = $1", user_id).one()`
(raising `postgres.NoRowsError` if no row is found), `.first()` for an optional
row, or `.all()`; rows are dicts. Writes use `await db.exec(sql, *params)`.
Transactions use `async with db.begin() as tx:` and commit on a clean exit.
`postgres.DatabaseError` exposes `.code`, e.g. `postgres.ErrorCode.UNIQUE_VIOLATION`.
Cursors are single-consumption; to stop early, iterate inside
`async with db.query(...) as rows:`. For Django, omit `migrations` and set
`DATABASES = {"default": encore_db(db.write())}` (`from encore.django import
database as encore_db`); other ORMs use `db.write().connection_string`.

For object storage, upload with `await uploads.upload(name, data)`. Download with
`d = await uploads.download(name)` (`last=n` reads the last `n` bytes), then
`await d.read()` or `async for chunk in d`. Pass `d.revision` to
`uploads.upload_if_match(name, data, d.revision)` for conditional writes.
Missing objects raise `objects.ObjectNotFound`; translate SDK errors to HTTP
responses. Pass helpers `db.read()`, `db.write()`, or
`uploads.ref(objects.Downloader)`, never the declaration or a method value such
as `db.query` (ENC0034).

ClickHouse: `events = clickhouse.Database("events", migrations="./migrations")`
(`encore.storage`). Parameters are named and typed in SQL, passed as a dict:
`await events.query("SELECT * FROM e WHERE id = {id:UInt64}", {"id": 5}).all()`;
also `exec(sql, params)` and `insert("e", [{"id": 5}])`. Pass `settings={...}`
per call (no transactions; `SET` does not persist). `events.read()` refuses
writes; schema changes belong in migrations or `events.admin()`. Wrap a JSON
column's dict in `clickhouse.Typed(value, "JSON")`.

Use `encore.pubsub.Topic` (or `OrderedTopic`, whose `publish` requires
`ordering_key=`), `Subscription`, and `Message`. A payload is a JSON value,
bytes, or a top-level Pydantic v2 model (validated on decode); dataclasses raise
`TypeError`. Give topics and subscriptions the type argument; it selects the
decoder. Assign the subscription at module scope and import its module before
startup. A handler that raises is retried:

    events = pubsub.Topic[Event]("events")
    async def handle_event(message: pubsub.Message[Event]) -> None: ...
    process = pubsub.Subscription[Event](events, "process", handler=handle_event,
        max_attempts=10, ack_deadline="60s", filter='attrs.region == "eu"')

Publish with `await events.publish(event, attributes={"region": "eu"})`.
`Message` has `data`, `attributes`, `id`, and `delivery_attempt` (from 1).
Options are keyword-only literals: `ack_deadline`, `message_retention`,
`min_backoff`, `max_backoff` (durations), `max_attempts` (1-100 deliveries
including the first, then dead-lettered; there is no `max_retries`),
`max_concurrency`, `worker`, and `filter` (CEL over `attrs`: `==`, `!=`,
`in [...]`, `.startsWith("x")`, `has(attrs.k)`, `&&`, `||`, `!`).

Serve an ASGI app (FastAPI, Starlette, Django's ASGI app) with `encore.run(app)`
under `if __name__ == "__main__":`; wrap Flask with
`encore.run(a2wsgi.WSGIMiddleware(app))`. A service without HTTP calls
`encore.run()`. This binds `ENCORE_LISTEN_ADDR`, runs the lifespan, starts
subscriptions, traces requests, and drains on shutdown. It does not serve
WebSockets; for those, keep your own server (such as Uvicorn) bound to
`ENCORE_LISTEN_ADDR`. With your own server, add `asgi.Middleware` (`from
encore.server import asgi`; `wsgi.Middleware` for WSGI) for tracing and Request
Context, and `await encore.start()` in the async startup hook (FastAPI: in
lifespan before `yield`) after importing resource modules; importing the SDK
starts no consumers. Once your server has finished its requests, while that loop still runs, await
`encore.shutdown.finish()` (FastAPI: in a
`finally` after `yield`, which Uvicorn runs after draining requests). Disable framework reloaders. Importing the SDK
initializes its native runtime, so launch through Encore and never fork after
import (Gunicorn `--preload`).

A manifest worker `"workers":{"indexer":{"module":"jobs.indexer"}}` runs
`python -m jobs.indexer`. A `Subscription(..., worker="indexer")` is consumed
only by that worker, which imports the subscription's module and calls
`encore.run()`. A worker with its own loop awaits `encore.start()`; on SIGTERM
(its own handler) it calls `shutdown.begin(cooperative=True)`, finishes, and
awaits `shutdown.finish()`.

Common declarations and operations (at module scope):

| Import | Declaration | Use |
|---|---|---|
| `from encore.storage import redis` | `cache = redis.Database("cache")` (`persistent=True` to avoid eviction) | `await cache.string.set(key, data, ex=60)`; `await cache.string.get(key)` returns bytes or None (`get[str](key)` decodes); `await cache.generic.delete(key)` |
| `from encore.secrets import Secret` | `api_key = Secret[str]("ApiKey", description="...")` | `api_key.value` is a str: `""` if unset locally (`encore run`, `encore test`), `KeyError` if unset when deployed. The constructor requires `[str]`. `scope="shared"` creates an app-wide value shared only with services that read it; `scope="global"` exposes it to every service. Another service binds a shared secret with `Secret[str].named("ApiKey")` |
| `from encore.config import Config` | `settings = Config[Settings]("settings")` | `settings.value` is the latest snapshot; `Settings` can be a dataclass |
| `from encore import metrics` | `orders = metrics.Counter("orders_placed")`; also `UpDownCounter`, `Gauge`, `Histogram`, and groups such as `CounterGroup[Labels]` | Synchronous: `increment()`, `add(n)`, `set(v)`, `record(v)`; groups use `.with_labels(Labels(...))` (a dataclass or TypedDict with `str`, `int`, or `bool` values) |
| `from encore import cron` | `cleanup = cron.Job("cleanup", path="/internal/cleanup", every="1h")` (or `schedule="0 4 * * *"`; `run_in={"local": True}` runs it on schedule locally) | Register `POST cleanup.path` on the framework; dedupe on the `cron.IDEMPOTENCY_KEY_HEADER` request header |
| `from encore import env` | none | `env.service("orders")`, `env.gateway("api")`, `env.frontend("web")` return the component in this environment, its base URL as `.url` (string literal name, ENC0038); `env.app_meta()` has the app and environment |

Config, secrets, and metrics belong to their declaring service by default. Call
another service with an `encore.clients` adapter (`httpx`, `requests`,
`aiohttp`, `niquests`; install e.g. `encore-dev[httpx]`), not a plain client,
so trace and Request Context propagate. Pass the name as a string literal (ENC0038):

    from encore.clients import httpx as clients
    billing = clients.service_client("billing")
    response = await billing.get("/invoices")

For each service in `clients`, Encore generates `encore_gen/clients/<service>/`
with one module of async functions per API: `from encore_gen.clients import
catalog`, `await catalog.openapi.get_product("x")`; failures raise
`encore.clients.CallError` with `.code` (`encore.errs.ErrCode`).
`asyncio` tasks and `asyncio.to_thread` carry trace and Request Context; a
`threading.Thread` or executor needs `contextvars.copy_context().run(fn)`.

A service with `"gateway":{}` in its manifest (and no ASGI app) hosts gateway
middleware that can authenticate and set Request Context fields:

    current_user = reqctx.Field[User]("user")  # from encore import gateway, reqctx
                                               # from encore.errs import ErrCode
    class Auth(gateway.Middleware):            # from encore.gateway import match
        match = match.path_prefix("/api")
        async def on_request(self, req: gateway.Request) -> None:
            user = await verify(req.header("authorization"))
            if user is None:
                raise gateway.reject(ErrCode.UNAUTHENTICATED, "invalid token")
            req.set(current_user, user)

Its entry point awaits `encore.start()` then `gateway.serve(Auth())` under
`asyncio.run`. Other services bind `current_user = reqctx.Field[User].named("user")` at
module scope and read `current_user.get()` (None if unset). Middleware sees only public routed requests; keep auth fail-closed.

`encore test` runs pytest through each Python service's package manager, so
each needs `pytest` as a dev dependency (and `pytest-asyncio` with
`asyncio_mode = "auto"`). Each test gets its own migrated database, bucket
prefix, Redis namespace, and Pub/Sub recording; use resources inside tests, not
at import or in session- or module-scoped fixtures. Seed with a fixture:

    from encore import testing
    SEEDED = testing.Fixture("users.seeded", setup=seed)  # snapshotted once
    @pytest.mark.encore(fixture=SEEDED)
    async def test_order_sends_receipt() -> None:
        await place_order("ada")
        [message] = testing.published(events)            # recorded, not delivered
        assert await testing.deliver(process) == 1        # runs the handler

Override per test with `testing.set_secret(api_key, "x")` and
`testing.set_config(settings, Settings(...))`. Other services are not started;
calls to them return 501, so mock them. A directory with `encore.systest.json`
(`{"lang":"python"}`) is a system test suite: services start on demand, subscriptions run, and
`await encore.testing.system.settled()` waits for triggered work.
Use the project's lint, typecheck, and test tools. Keep blocking work off async
handlers. Log with `encore.logs.info("placed", order_id=id)` (keywords become
fields) or `encore.logs.StructuredLogHandler()`; trace with `encore.tracing.span`.
`run`/`start()` make Encore's tracer provider OTel's global unless already set
and add Request Context extraction to its propagator.

## Rust

The Cargo package is `encore-dev`; its library is `encore` (keep that name: the
SDK's macros refer to it). The SDK covers infrastructure only: keep Axum or the
application's existing HTTP framework, and respect `Cargo.toml` and `Cargo.lock`.
The manifest's `"bin"` names the `[[bin]]` to run when there are several. Encore
builds with cargo (`--release` for `encore build`), keeps `encore-dev` at the
CLI's version (a release refuses an older exact `=` pin: use the matching CLI,
or update the pin and `Cargo.lock`), and enables `local`, `aws`, and `gcp`
itself; enable only `gateway`, `protobuf`, or `chromiumoxide` when used.

Serve the router with `encore::run`: it listens on `ENCORE_LISTEN_ADDR`
(HTTP/1.1 and h2c), records each request's span and Request Context, installs
Encore's log and trace layers, starts registered subscriptions, and drains on
shutdown. The service receives the full path, its `http` prefix included.

    #[tokio::main]
    async fn main() -> Result<(), encore::Error> {
        let app = axum::Router::new().nest("/orders", routes());
        encore::run(app).await // also takes tonic::service::Routes
    }

A process without HTTP ends `main` with `encore::run_worker().await`. To keep
`axum::serve`, call `encore::start()?` first, bind `encore::listen_addr()`, add
`.layer(encore::telemetry::http::layer())` (without it traces break and
`Field::get()` returns `None`), serve with
`.with_graceful_shutdown(encore::shutdown::signal())` (call `signal()` at
startup, or SIGTERM cuts off in-flight requests), and exit with
`std::process::exit(encore::shutdown::drained().await.code())`.

Declare resources as module-level statics built by their `const` constructors,
with literal names and options chained onto `new(..)`; never in a `let`,
`LazyLock`, or helper function:

    use encore::storage::postgres::{self, Database};
    use encore::objects::{self, Bucket};
    static DB: Database = Database::new("orders").migrations("./migrations");
    static UPLOADS: Bucket = Bucket::new("uploads");

`named("orders")` (on `Database`, `Bucket`, `Topic`, Redis and ClickHouse
databases, and `reqctx::Field`) binds a resource declared elsewhere, in any
language, and takes no options. Migrations are relative to the declaring file
(`src/main.rs` keeps them in `src/migrations`). Encore reads access from calls on
the static, so pass helpers a handle instead: `DB.read()`/`write()`/`admin()`
(accept `&impl postgres::Queryable`), `UPLOADS.reference::<objects::perms::Uploader>()`,
`TOPIC.reference::<pubsub::perms::Publisher>()`, or Redis `CACHE.read()`/`write()`.

Postgres, bucket, and ClickHouse errors (`postgres::Error`, `objects::Error`,
`clickhouse::Error`) do not convert into `encore::Error`, so a bare `?` will not
compile where `encore::Error` is returned. Map them with a fitting error code:

    let row = DB.query_opt("SELECT name FROM users WHERE id = $1", &[&id]).await
        .map_err(|e| encore::Error::internal(e.to_string()))?;
    let name: Option<String> = row.map(|row| row.get("name"));

Query methods follow tokio-postgres: `query`, `query_one` (else
`Error::NoRows`/`TooManyRows`), `execute(sql, &[&v])`; prefer `row.try_get(..)`
to `row.get(..)`, which panics on a type mismatch. Match `postgres::Error::Database(DatabaseError { code:
ErrorCode::UniqueViolation, .. })` for conflicts. Transactions:
`let tx = DB.transaction().await?`, the same methods on `tx`, then
`tx.commit().await` (dropping `tx` rolls back). For sqlx or Diesel, connect with
`DB.connection_string()?` and keep schema changes in Encore's migrations.
Objects: `UPLOADS.upload(key, bytes).await` (chain `.content_type(..)` before
`.await`), and `UPLOADS.download(key).await?.bytes().await` for a `Vec<u8>`; the
download handle also has `size()` and `revision()`, and a missing object is
`Err(objects::Error::NotFound)`.

ClickHouse (`encore::storage::clickhouse::Database`) is declared like Postgres;
parameters are typed in the SQL: `EVENTS.read().query("... WHERE kind =
{kind:String}").param("kind", kind).fetch_all::<Event>().await`. Insert with
`EVENTS.insert("events", &rows).await`. Use `chrono::DateTime<Utc>`; there are no
transactions, so pass `.setting(k, v)` per call.

Pub/Sub uses `encore::pubsub::{Topic, OrderedTopic, Subscription, Message,
PublishOptions}`. Derive `Serialize, Deserialize` on the event:

    static SIGNUPS: Topic<Signup> = Topic::new("signups");

    #[encore::pubsub::register]
    static WELCOME: Subscription<Signup> =
        Subscription::new(&SIGNUPS, "send-welcome", send_welcome)
            .max_attempts(5) // deliveries before dead-lettering: 1-100, default 100
            .filter(r#"attrs.source != "import""#);
    async fn send_welcome(msg: Message<Signup>) -> Result<(), encore::Error> { .. }

`register` makes `encore::run`, `run_worker`, or `start` start it. Options (also `min_backoff`,
`max_backoff`, `ack_deadline`, `max_concurrency`) take literals. Returning `Err`
retries with backoff. `msg` has `id`, `data`, `attributes`, and
`delivery_attempt`. Publish with `SIGNUPS.publish(&event).await?` (returns the message
ID), or `publish_with(&event, PublishOptions::new().attribute("source", "import"))`
to set filter attributes. An `OrderedTopic` takes a non-empty key:
`publish(&event, &key)`. A subscription declared in a library target starts only
in a binary that links its module (`use my_crate::subscriptions as _;`).

A worker is another `[[bin]]` of the package: `"workers":{"mailer":{"bin":"mailer",
"instances":"one"}}`; share code through `src/lib.rs`. Chain `.worker("mailer")`
onto its subscriptions. Its `main` awaits `encore::run_worker()`, or calls
`encore::start()?` and runs a loop that selects on `encore::shutdown::signal()`
and exits with `drained().await.code()`.

Common declarations (paths under `encore`). Configs, secrets, and metrics belong
to the declaring service; chain `.shared()` for an app-wide value granted to the
services that use it, or `.global()` for every service:

| Resource | Declaration | Use |
|---|---|---|
| Redis | `static CACHE: storage::redis::Database = storage::redis::Database::new("cache");` (`.persistent()` to disable eviction) | `CACHE.string().set(key, v).await?`; `CACHE.string().get::<Option<String>>(key).await?`; `CACHE.generic().del(key).await?`. Call commands on the group expression, never a stored group |
| Secret | `static KEY: secrets::Secret = secrets::Secret::new("ApiKey");` | `KEY.value()` derefs to `String`; read it where used, never cache or log it. An unset secret reads `""` locally and panics in deployed environments |
| Config | `static SETTINGS: config::Config<Settings> = config::Config::new("settings");` | `SETTINGS.get()` returns a snapshot that derefs to `Settings`; `SETTINGS.on_change(callback)` to rebuild derived clients. Derive `serde::Deserialize, config::ConfigType`; use `config::Duration` (`"30s"`), not `std::time::Duration` |
| Metrics | `static REQUESTS: metrics::Counter = metrics::Counter::new("requests_total");` Also `UpDownCounter`, `Gauge`, `Histogram` (`.unit("s")`, `.buckets(&[..])`), and `CounterGroup<L>` with `#[derive(metrics::Labels)]` on `L` | `REQUESTS.increment()`, `.add(n)`, `.set(v)`, `.record(v)`; `GROUP.with(&L { .. }).increment()`. Keep labels low-cardinality |
| Cron | `static CLEANUP: cron::Job = cron::Job::new("cleanup", "/internal/cleanup", cron::Schedule::Every("1h"));` (or `Schedule::Cron("0 4 * * *")`; `.run_in_local(true)` to run under `encore run`) | Route POST `CLEANUP.path()` on the top-level router (not inside `nest`); dedupe runs on the `cron::IDEMPOTENCY_KEY_HEADER` header |
| Request Context | `static USER: reqctx::Field<User> = reqctx::Field::new("user");` (`.pubsub()` carries it on published messages) | `USER.get()` returns `Option<User>`; `USER.scope(&user, fut)?.await` sets it for outbound calls |

Call another service with `encore::clients`, not a plain HTTP client, so trace
and Request Context propagate. Pass the service name as a string literal in a
direct call (ENC0038); the same holds for `encore::env::service("billing")`,
`encore::env::gateway("api")` and `encore::env::frontend("web")`, which return
the component (`.url` is its base URL without a trailing slash; a gateway or
frontend also has `.origins`) and panic if the app has none of that name:

    static BILLING: encore::clients::ServiceClient = encore::clients::ServiceClient::new("billing");
    let resp = BILLING.get("/invoices").send().await; // reqwest::Result<Response>

With `"clients":["billing"]`, Encore writes `src/encore_gen/`: declare
`mod encore_gen;` at the crate root and call
`encore_gen::clients::billing::<entry>::<operation>(..).await?` (e.g.
`billing::openapi::get_invoice(id)`); its error converts into `encore::Error`,
and `.unless_not_found()` (`clients::UnlessNotFound`) turns `NotFound` into
`None`. Spawned tasks need `fut.with_current_context()` to keep trace and
Request Context.

For gateway auth, a service with `"gateway": {}` in its manifest (and no `api`)
enables the `gateway` feature, implements `encore::gateway::Middleware` (under
`#[gateway::async_trait]`), and its `main` awaits `gateway::serve([gateway::register(
"auth", Hooks::REQUEST, Auth).matching(gateway::matcher::path_prefix("/api"))])`.
`on_request(&self, req: &RequestView)` reads `req.header(..)` and returns
`Ok(gateway::reject(ErrCode::Unauthenticated, ".."))` or
`Ok(gateway::proceed().set_field(&USER, &user)?.into())`. It sees only public
requests the gateway routes; services still check `USER.get()`.

Tests are ordinary `#[tokio::test]` functions run by `encore test` (`cargo test`).
Subscriptions and cron jobs do not run. Assert on `encore::testing::published(&SIGNUPS)?` and run a handler with
`encore::testing::deliver(&WELCOME).await?` (returns the count handled; no retry
policy). Override values for one test with `encore::testing::set_secret(&KEY,
"x")?` and `set_config(&SETTINGS, serde_json::json!({..}))?`. Declare seed data
with `encore::fixture! { static SEEDED = async { ..; Ok(()) }; }` and call
`SEEDED.load().await?` before the test's first resource use. A crate with `encore.systest.json` runs system tests against the whole app: wait
for async work with `encore::testing::system::settled().await?`.

`tracing::info!` and `log::info!` are recorded through the layers `run`,
`run_worker`, and `start` install (never hold a span guard across `.await`).
`run`, `run_worker`, and `start` also replace OTel's global tracer provider and
propagator, even one the app set first: to keep yours, call `start` and register
yours after it. An app with its own subscriber calls
`encore::builder().without_logging().without_tracing().start()?` and adds
`encore::telemetry::tracing::layer()`. Pass `encore::metrics::meter_provider()`
to OTel metrics explicitly. Run `cargo fmt`, `cargo check`, and tests.
