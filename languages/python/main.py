"""A users CRUD API on FastAPI, stored in Postgres. Same contract as every
users-* service (see the README at the app root).

GET    /users-python/users       list up to 100 users, by id
POST   /users-python/users       create one from {"username": "...", "password": "..."}
GET    /users-python/users/{id}  get one
PATCH  /users-python/users/{id}  update {"username": "...", "password": "..."}, either field optional
DELETE /users-python/users/{id}  delete one

Benchmark endpoints: /users-python/ping, /json, /cpu, /sort and /search (see bench/, one module each).

Bodies and ids are parsed by hand, not by Pydantic, so that every invalid
input gets the same 400 and message as in the other languages.
"""

import asyncio
import json
import logging
import re
from dataclasses import dataclass
from typing import Any

import bcrypt
import bench
import encore
from encore.config import Config
from encore.storage import postgres
from fastapi import APIRouter, FastAPI, Request, Response
from fastapi.responses import JSONResponse

SERVICE = "users-python"

# Encore provisions the database and applies ./migrations before starting.
db = postgres.Database("users_python", migrations="./migrations")


@dataclass
class Settings:
    bcrypt_cost: int


# Read from settings.config.toml.
settings = Config[Settings]("settings")

logger = logging.getLogger(__name__)

USERNAME_RE = re.compile(r"[A-Za-z0-9_.-]{3,32}")
ID_RE = re.compile(r"[0-9]{1,19}")
MAX_ID = 2**63 - 1

MSG_BODY = "invalid request body"
MSG_USERNAME = "username must be 3-32 characters: letters, digits, '_', '.' or '-'"
MSG_PASSWORD = "password must be 8-72 bytes"
MSG_EMPTY = "nothing to update"
MSG_ID = "invalid id"
MSG_NOT_FOUND = "user not found"
MSG_TAKEN = "username already taken"
MSG_INTERNAL = "internal error"

# The columns of a user, with timestamps formatted by Postgres so every
# service returns byte-identical values.
COLUMNS = """id, username,
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at"""


def error(message: str, status: int) -> JSONResponse:
    return JSONResponse({"error": message}, status_code=status)


def user(row: dict[str, Any]) -> dict[str, Any]:
    return {
        "id": row["id"],
        "username": row["username"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


async def read_input(request: Request) -> dict[str, str] | None:
    """Parses a body that must be a single JSON object. Unknown fields are
    ignored, and a field that is null counts as absent."""
    try:
        body = json.loads(await request.body())
    except ValueError:
        return None
    if not isinstance(body, dict):
        return None
    out: dict[str, str] = {}
    for key in ("username", "password"):
        value = body.get(key)
        if value is None:
            continue
        if not isinstance(value, str):
            return None
        out[key] = value
    return out


def valid_username(username: str) -> bool:
    return USERNAME_RE.fullmatch(username) is not None


def password_bytes(password: str) -> bytes:
    return password.encode("utf-8", "surrogatepass")


def valid_password(password: str) -> bool:
    return 8 <= len(password_bytes(password)) <= 72


async def hash_password(password: str) -> str:
    # bcrypt releases the GIL while hashing; run it on a thread so the event
    # loop keeps serving other requests.
    salt = bcrypt.gensalt(rounds=settings.value.bcrypt_cost)
    hashed = await asyncio.to_thread(bcrypt.hashpw, password_bytes(password), salt)
    return hashed.decode()


def parse_id(raw: str) -> int | None:
    if ID_RE.fullmatch(raw) is None:
        return None
    value = int(raw)
    return value if 1 <= value <= MAX_ID else None


def is_unique_violation(err: postgres.DatabaseError) -> bool:
    return err.code is postgres.ErrorCode.UNIQUE_VIOLATION


# The service receives the full path, its /users-python prefix included.
router = APIRouter(prefix=f"/{SERVICE}")


@router.get("/users")
async def list_users() -> Response:
    rows = await db.query(f"SELECT {COLUMNS} FROM users ORDER BY id LIMIT 100").all()
    return JSONResponse([user(r) for r in rows])


@router.post("/users")
async def create_user(request: Request) -> Response:
    data = await read_input(request)
    if data is None:
        return error(MSG_BODY, 400)
    username, password = data.get("username"), data.get("password")
    if username is None or not valid_username(username):
        return error(MSG_USERNAME, 400)
    if password is None or not valid_password(password):
        return error(MSG_PASSWORD, 400)
    hashed = await hash_password(password)
    try:
        row = await db.query(
            f"INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING {COLUMNS}",
            username,
            hashed,
        ).one()
    except postgres.DatabaseError as e:
        if is_unique_violation(e):
            return error(MSG_TAKEN, 409)
        raise
    return JSONResponse(user(row), status_code=201)


@router.get("/users/{raw_id}")
async def get_user(raw_id: str) -> Response:
    user_id = parse_id(raw_id)
    if user_id is None:
        return error(MSG_ID, 400)
    row = await db.query(f"SELECT {COLUMNS} FROM users WHERE id = $1", user_id).first()
    if row is None:
        return error(MSG_NOT_FOUND, 404)
    return JSONResponse(user(row))


@router.patch("/users/{raw_id}")
async def update_user(raw_id: str, request: Request) -> Response:
    user_id = parse_id(raw_id)
    if user_id is None:
        return error(MSG_ID, 400)
    data = await read_input(request)
    if data is None:
        return error(MSG_BODY, 400)
    username, password = data.get("username"), data.get("password")
    if username is None and password is None:
        return error(MSG_EMPTY, 400)
    if username is not None and not valid_username(username):
        return error(MSG_USERNAME, 400)
    if password is not None and not valid_password(password):
        return error(MSG_PASSWORD, 400)
    hashed = await hash_password(password) if password is not None else None
    try:
        # A field left out keeps its current value.
        row = await db.query(
            f"""UPDATE users SET username = COALESCE($2, username),
                    password_hash = COALESCE($3, password_hash), updated_at = now()
                WHERE id = $1 RETURNING {COLUMNS}""",
            user_id,
            username,
            hashed,
        ).first()
    except postgres.DatabaseError as e:
        if is_unique_violation(e):
            return error(MSG_TAKEN, 409)
        raise
    if row is None:
        return error(MSG_NOT_FOUND, 404)
    return JSONResponse(user(row))


@router.delete("/users/{raw_id}")
async def delete_user(raw_id: str) -> Response:
    user_id = parse_id(raw_id)
    if user_id is None:
        return error(MSG_ID, 400)
    result = await db.exec("DELETE FROM users WHERE id = $1", user_id)
    if result.rows_affected == 0:
        return error(MSG_NOT_FOUND, 404)
    return Response(status_code=204)


app = FastAPI(title=SERVICE, docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(router)
app.include_router(bench.router)


@app.exception_handler(Exception)
async def internal_error(request: Request, exc: Exception) -> Response:
    logger.exception("request failed")
    return error(MSG_INTERNAL, 500)


if __name__ == "__main__":
    encore.run(app)
