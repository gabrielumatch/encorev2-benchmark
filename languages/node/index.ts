// A users CRUD API on Node's own node:http, stored in Postgres. Same contract
// as every users-* service (see the README at the app root). Node runs this
// TypeScript directly by stripping the types.
//
//   GET    /users-node/users       list up to 100 users, by id
//   POST   /users-node/users       create one from {"username": "...", "password": "..."}
//   GET    /users-node/users/:id   get one
//   PATCH  /users-node/users/:id   update {"username": "...", "password": "..."}, either field optional
//   DELETE /users-node/users/:id   delete one
//
// Benchmark endpoints: /users-node/ping, /json, /cpu, /sort, /search, /image, /regex and /parse (see bench/, one file each).
import type { IncomingMessage, ServerResponse } from "node:http";
import { run } from "@encore.dev/sdk";
import { config } from "@encore.dev/sdk/config";
import log from "@encore.dev/sdk/log";
import { Database, DatabaseError, ErrorCode } from "@encore.dev/sdk/storage/postgres";
import bcrypt from "bcrypt";
import { cpu } from "./bench/cpu.ts";
import { jsonItems } from "./bench/json.ts";
import { ping } from "./bench/ping.ts";
import { image } from "./bench/image.ts";
import { search } from "./bench/search.ts";
import { sort } from "./bench/sort.ts";
import { regex } from "./bench/regex.ts";
import { parse } from "./bench/parse.ts";
import { sendJSON } from "./bench/respond.ts";

const prefix = "/users-node/users";

// Encore provisions the database and applies ./migrations before starting.
const db = new Database("users_node", { migrations: "./migrations" });

// Read from settings.config.toml.
interface Settings {
  bcrypt_cost: number;
}
export const settings = config<Settings>("settings");

const usernameRe = /^[A-Za-z0-9_.-]{3,32}$/;
const idRe = /^[0-9]{1,19}$/;
const maxId = 9223372036854775807n;
const maxBody = 64 * 1024;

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

interface Row {
  id: bigint | number | string;
  username: string;
  created_at: string;
  updated_at: string;
}

const toUser = (r: Row) => ({
  id: Number(r.id),
  username: r.username,
  created_at: r.created_at,
  updated_at: r.updated_at,
});

const error = (res: ServerResponse, status: number, message: string): void =>
  sendJSON(res, status, { error: message });

interface Input {
  username?: string;
  password?: string;
}

async function readBody(req: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBody) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

// readInput parses a body that must be a single JSON object. Unknown fields
// are ignored, and a field that is null counts as absent.
async function readInput(req: IncomingMessage): Promise<Input | undefined> {
  let body: unknown;
  try {
    const text = await readBody(req);
    if (text === undefined) return undefined;
    body = JSON.parse(text);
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

// The native bcrypt module hashes on libuv's thread pool, off the event loop.
const hashPassword = (p: string): Promise<string> => bcrypt.hash(p, settings().bcrypt_cost);

const isUniqueViolation = (err: unknown): boolean =>
  err instanceof DatabaseError && err.code === ErrorCode.UniqueViolation;

function parseId(s: string): bigint | undefined {
  if (!idRe.test(s)) return undefined;
  const id = BigInt(s);
  return id >= 1n && id <= maxId ? id : undefined;
}

async function listUsers(res: ServerResponse): Promise<void> {
  const rows = await db.queryAll<Row>`
    SELECT id, username,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
    FROM users ORDER BY id LIMIT 100`;
  sendJSON(res, 200, rows.map(toUser));
}

async function createUser(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const input = await readInput(req);
  if (!input) return error(res, 400, msg.body);
  if (input.username === undefined || !usernameRe.test(input.username)) return error(res, 400, msg.username);
  if (input.password === undefined || !validPassword(input.password)) return error(res, 400, msg.password);
  const hash = await hashPassword(input.password);
  try {
    const row = await db.queryRow<Row>`
      INSERT INTO users (username, password_hash) VALUES (${input.username}, ${hash})
      RETURNING id, username,
        to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
        to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`;
    sendJSON(res, 201, toUser(row!));
  } catch (err) {
    if (isUniqueViolation(err)) return error(res, 409, msg.taken);
    throw err;
  }
}

async function getUser(res: ServerResponse, id: bigint): Promise<void> {
  const row = await db.queryRow<Row>`
    SELECT id, username,
      to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
      to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at
    FROM users WHERE id = ${id}`;
  if (!row) return error(res, 404, msg.notFound);
  sendJSON(res, 200, toUser(row));
}

async function updateUser(req: IncomingMessage, res: ServerResponse, id: bigint): Promise<void> {
  const input = await readInput(req);
  if (!input) return error(res, 400, msg.body);
  if (input.username === undefined && input.password === undefined) return error(res, 400, msg.empty);
  if (input.username !== undefined && !usernameRe.test(input.username)) return error(res, 400, msg.username);
  if (input.password !== undefined && !validPassword(input.password)) return error(res, 400, msg.password);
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
    if (!row) return error(res, 404, msg.notFound);
    sendJSON(res, 200, toUser(row));
  } catch (err) {
    if (isUniqueViolation(err)) return error(res, 409, msg.taken);
    throw err;
  }
}

async function deleteUser(res: ServerResponse, id: bigint): Promise<void> {
  const { rowsAffected } = await db.exec`DELETE FROM users WHERE id = ${id}`;
  if (rowsAffected === 0n) return error(res, 404, msg.notFound);
  res.writeHead(204).end();
}

async function route(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://localhost");
  const { pathname } = url;
  const method = req.method ?? "GET";
  if (method === "GET") {
    if (pathname === "/users-node/ping") return ping(res);
    if (pathname === "/users-node/json") return jsonItems(res);
    if (pathname === "/users-node/cpu") return cpu(res, url);
    if (pathname === "/users-node/sort") return sort(res, url);
    if (pathname === "/users-node/search") return search(res, url);
    if (pathname === "/users-node/image") return image(res, url);
    if (pathname === "/users-node/regex") return regex(res);
  }
  if (req.method === "POST" && pathname === "/users-node/parse") return parse(req, res);
  if (pathname === prefix) {
    if (method === "GET") return listUsers(res);
    if (method === "POST") return createUser(req, res);
    return error(res, 405, "method not allowed");
  }
  if (!pathname.startsWith(`${prefix}/`)) return error(res, 404, "not found");
  const rest = pathname.slice(prefix.length + 1);
  if (rest.includes("/")) return error(res, 404, "not found");
  if (!["GET", "PATCH", "DELETE"].includes(method)) return error(res, 405, "method not allowed");
  const id = parseId(rest);
  if (id === undefined) return error(res, 400, msg.id);
  if (method === "GET") return getUser(res, id);
  if (method === "PATCH") return updateUser(req, res, id);
  return deleteUser(res, id);
}

function handle(req: IncomingMessage, res: ServerResponse): void {
  route(req, res).catch((err: unknown) => {
    log.error(err, "request failed");
    if (!res.headersSent) error(res, 500, msg.internal);
    else res.end();
  });
}

// Listens where Encore assigns the service, traces each request, and drains
// in-flight requests on shutdown.
await run(handle);
