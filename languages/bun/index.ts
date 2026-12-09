// A users CRUD API on Bun.serve, stored in Postgres. Same contract as every
// users-* service (see the README at the app root).
//
//   GET    /users-bun/users       list up to 100 users, by id
//   POST   /users-bun/users       create one from {"username": "...", "password": "..."}
//   GET    /users-bun/users/:id   get one
//   PATCH  /users-bun/users/:id   update {"username": "...", "password": "..."}, either field optional
//   DELETE /users-bun/users/:id   delete one
//
// Benchmark endpoints: /users-bun/ping, /json, /cpu, /sort, /search, /image, /regex and /parse (see bench/, one file each).
import { listenAddr, start } from "@encore.dev/sdk";
import { config } from "@encore.dev/sdk/config";
import log from "@encore.dev/sdk/log";
import { onShutdown } from "@encore.dev/sdk/shutdown";
import { Database, DatabaseError, ErrorCode } from "@encore.dev/sdk/storage/postgres";
import { instrument } from "@encore.dev/sdk/tracing/bun";
import { cpu } from "./bench/cpu";
import { jsonItems } from "./bench/json";
import { ping } from "./bench/ping";
import { image } from "./bench/image";
import { search } from "./bench/search";
import { sort } from "./bench/sort";
import { regex } from "./bench/regex";
import { parse } from "./bench/parse";

const prefix = "/users-bun/users";

// Encore provisions the database and applies ./migrations before starting.
const db = new Database("users_bun", { migrations: "./migrations" });

// Read from settings.config.toml.
interface Settings {
  bcrypt_cost: number;
}
export const settings = config<Settings>("settings");

const usernameRe = /^[A-Za-z0-9_.-]{3,32}$/;
const idRe = /^[0-9]{1,19}$/;
const maxId = 9223372036854775807n;

const msg = {
  body: "invalid request body",
  username: "username must be 3-32 characters: letters, digits, '_', '.' or '-'",
  password: "password must be 8-72 bytes",
  empty: "nothing to update",
  id: "invalid id",
  notFound: "user not found",
  taken: "username already taken",
  internal: "internal error",
} as const;

interface User {
  id: number;
  username: string;
  created_at: string;
  updated_at: string;
}

interface Row {
  id: bigint | number | string;
  username: string;
  created_at: string;
  updated_at: string;
}

const toUser = (r: Row): User => ({
  id: Number(r.id),
  username: r.username,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

const json = (body: unknown, status = 200): Response => Response.json(body, { status });
const error = (message: string, status: number): Response => json({ error: message }, status);

interface Input {
  username?: string;
  password?: string;
}

// readInput parses a body that must be a single JSON object. Unknown fields
// are ignored, and a field that is null counts as absent.
async function readInput(req: Request): Promise<Input | undefined> {
  let body: unknown;
  try {
    body = JSON.parse(await req.text());
  } catch {
    return undefined;
  }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return undefined;
  const input: Input = {};
  for (const key of ["username", "password"] as const) {
    const v = (body as Record<string, unknown>)[key];
    if (v === undefined || v === null) continue;
    if (typeof v !== "string") return undefined;
    input[key] = v;
  }
  return input;
}

const validPassword = (p: string): boolean => {
  const n = Buffer.byteLength(p, "utf8");
  return n >= 8 && n <= 72;
};

// Bun hashes on a worker thread, off the event loop.
const hashPassword = (p: string): Promise<string> =>
  Bun.password.hash(p, { algorithm: "bcrypt", cost: settings().bcrypt_cost });

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof DatabaseError && err.code === ErrorCode.UniqueViolation;

function parseId(s: string): bigint | undefined {
  if (!idRe.test(s)) return undefined;
  const id = BigInt(s);
  return id >= 1n && id <= maxId ? id : undefined;
}

async function listUsers(): Promise<Response> {
  const rows = await db.queryAll<Row>`
    SELECT id, username,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
    FROM users ORDER BY id LIMIT 100`;
  return json(rows.map(toUser));
}

async function createUser(req: Request): Promise<Response> {
  const input = await readInput(req);
  if (!input) return error(msg.body, 400);
  if (input.username === undefined || !usernameRe.test(input.username)) return error(msg.username, 400);
  if (input.password === undefined || !validPassword(input.password)) return error(msg.password, 400);
  const hash = await hashPassword(input.password);
  try {
    const row = await db.queryRow<Row>`
      INSERT INTO users (username, password_hash) VALUES (${input.username}, ${hash})
      RETURNING id, username,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;
    return json(toUser(row!), 201);
  } catch (err) {
    if (isUniqueViolation(err)) return error(msg.taken, 409);
    throw err;
  }
}

async function getUser(id: bigint): Promise<Response> {
  const row = await db.queryRow<Row>`
    SELECT id, username,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
    FROM users WHERE id = ${id}`;
  return row ? json(toUser(row)) : error(msg.notFound, 404);
}

async function updateUser(id: bigint, req: Request): Promise<Response> {
  const input = await readInput(req);
  if (!input) return error(msg.body, 400);
  if (input.username === undefined && input.password === undefined) return error(msg.empty, 400);
  if (input.username !== undefined && !usernameRe.test(input.username)) return error(msg.username, 400);
  if (input.password !== undefined && !validPassword(input.password)) return error(msg.password, 400);
  const hash = input.password === undefined ? null : await hashPassword(input.password);
  try {
    // A field left out keeps its current value.
    const row = await db.queryRow<Row>`
      UPDATE users SET username = COALESCE(${input.username ?? null}, username),
        password_hash = COALESCE(${hash}, password_hash), updated_at = now()
      WHERE id = ${id}
      RETURNING id, username,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;
    return row ? json(toUser(row)) : error(msg.notFound, 404);
  } catch (err) {
    if (isUniqueViolation(err)) return error(msg.taken, 409);
    throw err;
  }
}

async function deleteUser(id: bigint): Promise<Response> {
  const { rowsAffected } = await db.exec`DELETE FROM users WHERE id = ${id}`;
  return rowsAffected === 0n ? error(msg.notFound, 404) : new Response(null, { status: 204 });
}

async function route(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const { pathname } = url;
  if (req.method === "GET") {
    if (pathname === "/users-bun/ping") return ping();
    if (pathname === "/users-bun/json") return jsonItems();
    if (pathname === "/users-bun/cpu") return cpu(url);
    if (pathname === "/users-bun/sort") return sort(url);
    if (pathname === "/users-bun/search") return search(url);
    if (pathname === "/users-bun/image") return image(url);
    if (pathname === "/users-bun/regex") return regex();
  }
  if (req.method === "POST" && pathname === "/users-bun/parse") return parse(req);
  if (pathname === prefix) {
    if (req.method === "GET") return listUsers();
    if (req.method === "POST") return createUser(req);
    return error("method not allowed", 405);
  }
  if (!pathname.startsWith(`${prefix}/`)) return error("not found", 404);
  const rest = pathname.slice(prefix.length + 1);
  if (rest.includes("/")) return error("not found", 404);
  if (!["GET", "PATCH", "DELETE"].includes(req.method)) return error("method not allowed", 405);
  const id = parseId(rest);
  if (id === undefined) return error(msg.id, 400);
  if (req.method === "GET") return getUser(id);
  if (req.method === "PATCH") return updateUser(id, req);
  return deleteUser(id);
}

async function handle(req: Request): Promise<Response> {
  try {
    return await route(req);
  } catch (err) {
    log.error(err, "request failed");
    return error(msg.internal, 500);
  }
}

const addr = listenAddr();
const at = addr.lastIndexOf(":");
const server = Bun.serve(
  instrument({ hostname: addr.slice(0, at), port: Number(addr.slice(at + 1)), fetch: handle }),
);

await start();
log.info("listening", { addr: `${server.hostname}:${server.port}` });

// On shutdown, finish the requests in flight before Encore flushes telemetry.
onShutdown(() => server.stop());
