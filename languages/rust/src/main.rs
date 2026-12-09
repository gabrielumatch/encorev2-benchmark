//! A users CRUD API on Axum, stored in Postgres. Same contract as every
//! users-* service (see the README at the app root).
//!
//!   GET    /users-rust/users        list up to 100 users, by id
//!   POST   /users-rust/users        create one from {"username": "...", "password": "..."}
//!   GET    /users-rust/users/{id}   get one
//!   PATCH  /users-rust/users/{id}   update {"username": "...", "password": "..."}, either field optional
//!   DELETE /users-rust/users/{id}   delete one
//!
//! Benchmark endpoints: /users-rust/ping, /json, /cpu, /sort, /search, /image, /regex and /parse (see src/bench/, one file each).
//!
//! Bodies and ids are parsed by hand, not by Axum's extractors, so that every
//! invalid input gets the same 400 and message as in the other languages.

mod bench;

use axum::body::Bytes;
use axum::extract::Path;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::routing::get;
use axum::{Json, Router};
use encore::config::{Config, ConfigType};
use encore::storage::postgres::{self, Database, DatabaseError, ErrorCode, Row};
use serde::{Deserialize, Serialize};
use serde_json::Value;

// Encore provisions the database and applies the migrations in ./migrations
// (next to this file) before the service starts.
static DB: Database = Database::new("users_rust").migrations("./migrations");

/// Read from settings.config.toml.
#[derive(Deserialize, ConfigType)]
struct Settings {
    /// Cost factor for bcrypt password hashes.
    bcrypt_cost: u32,
}

static SETTINGS: Config<Settings> = Config::new("settings");

/// The columns of a user, with timestamps formatted by Postgres so every
/// service returns byte-identical values.
const COLUMNS: &str = r#"id, username,
    to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
    to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at"#;

const MSG_BODY: &str = "invalid request body";
const MSG_USERNAME: &str = "username must be 3-32 characters: letters, digits, '_', '.' or '-'";
const MSG_PASSWORD: &str = "password must be 8-72 bytes";
const MSG_EMPTY: &str = "nothing to update";
const MSG_ID: &str = "invalid id";
const MSG_NOT_FOUND: &str = "user not found";
const MSG_TAKEN: &str = "username already taken";
const MSG_INTERNAL: &str = "internal error";

#[derive(Serialize)]
struct User {
    id: i64,
    username: String,
    created_at: String,
    updated_at: String,
}

impl User {
    fn from_row(row: &Row) -> Result<Self, ApiError> {
        Ok(Self {
            id: row.try_get("id")?,
            username: row.try_get("username")?,
            created_at: row.try_get("created_at")?,
            updated_at: row.try_get("updated_at")?,
        })
    }
}

/// GET /users-rust/users
async fn list_users() -> Result<Json<Vec<User>>, ApiError> {
    let sql = format!("SELECT {COLUMNS} FROM users ORDER BY id LIMIT 100");
    let rows = DB.query(&sql, &[]).await?;
    let users = rows.iter().map(User::from_row).collect::<Result<_, _>>()?;
    Ok(Json(users))
}

/// POST /users-rust/users
async fn create_user(body: Bytes) -> Result<(StatusCode, Json<User>), ApiError> {
    let input = read_input(&body)?;
    let username = input
        .username
        .filter(|u| valid_username(u))
        .ok_or(ApiError::BadRequest(MSG_USERNAME))?;
    let password = input
        .password
        .filter(|p| valid_password(p))
        .ok_or(ApiError::BadRequest(MSG_PASSWORD))?;
    let hash = hash_password(password).await?;
    let sql =
        format!("INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING {COLUMNS}");
    let row = DB.query_one(&sql, &[&username, &hash]).await?;
    Ok((StatusCode::CREATED, Json(User::from_row(&row)?)))
}

/// GET /users-rust/users/{id}
async fn get_user(Path(raw_id): Path<String>) -> Result<Json<User>, ApiError> {
    let id = parse_id(&raw_id)?;
    let sql = format!("SELECT {COLUMNS} FROM users WHERE id = $1");
    let row = DB
        .query_opt(&sql, &[&id])
        .await?
        .ok_or(ApiError::NotFound)?;
    Ok(Json(User::from_row(&row)?))
}

/// PATCH /users-rust/users/{id}
async fn update_user(Path(raw_id): Path<String>, body: Bytes) -> Result<Json<User>, ApiError> {
    let id = parse_id(&raw_id)?;
    let input = read_input(&body)?;
    if input.username.is_none() && input.password.is_none() {
        return Err(ApiError::BadRequest(MSG_EMPTY));
    }
    if input
        .username
        .as_deref()
        .is_some_and(|u| !valid_username(u))
    {
        return Err(ApiError::BadRequest(MSG_USERNAME));
    }
    if input
        .password
        .as_deref()
        .is_some_and(|p| !valid_password(p))
    {
        return Err(ApiError::BadRequest(MSG_PASSWORD));
    }
    let hash = match input.password {
        Some(p) => Some(hash_password(p).await?),
        None => None,
    };
    // A field left out keeps its current value.
    let sql = format!(
        "UPDATE users SET username = COALESCE($2, username),
            password_hash = COALESCE($3, password_hash), updated_at = now()
         WHERE id = $1 RETURNING {COLUMNS}"
    );
    let row = DB
        .query_opt(&sql, &[&id, &input.username, &hash])
        .await?
        .ok_or(ApiError::NotFound)?;
    Ok(Json(User::from_row(&row)?))
}

/// DELETE /users-rust/users/{id}
async fn delete_user(Path(raw_id): Path<String>) -> Result<StatusCode, ApiError> {
    let id = parse_id(&raw_id)?;
    let deleted = DB
        .execute("DELETE FROM users WHERE id = $1", &[&id])
        .await?;
    if deleted == 0 {
        return Err(ApiError::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Default)]
struct Input {
    username: Option<String>,
    password: Option<String>,
}

/// Parses a body that must be a single JSON object. Unknown fields are
/// ignored, and a field that is null counts as absent.
fn read_input(body: &[u8]) -> Result<Input, ApiError> {
    let Ok(Value::Object(mut obj)) = serde_json::from_slice::<Value>(body) else {
        return Err(ApiError::BadRequest(MSG_BODY));
    };
    let mut field = |key: &str| match obj.remove(key) {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(Some(s)),
        Some(_) => Err(ApiError::BadRequest(MSG_BODY)),
    };
    Ok(Input {
        username: field("username")?,
        password: field("password")?,
    })
}

fn valid_username(u: &str) -> bool {
    (3..=32).contains(&u.len())
        && u.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn valid_password(p: &str) -> bool {
    (8..=72).contains(&p.len())
}

fn parse_id(raw: &str) -> Result<i64, ApiError> {
    if raw.is_empty() || raw.len() > 19 || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return Err(ApiError::BadRequest(MSG_ID));
    }
    match raw.parse::<i64>() {
        Ok(id) if id >= 1 => Ok(id),
        _ => Err(ApiError::BadRequest(MSG_ID)),
    }
}

/// Hashes on Tokio's blocking pool, so the async workers keep serving requests.
async fn hash_password(password: String) -> Result<String, ApiError> {
    let cost = SETTINGS.get().bcrypt_cost;
    tokio::task::spawn_blocking(move || bcrypt::hash(password, cost))
        .await
        .map_err(|e| ApiError::Internal(e.to_string()))?
        .map_err(|e| ApiError::Internal(e.to_string()))
}

/// What a handler fails with, answered as `{"error": "..."}`.
enum ApiError {
    BadRequest(&'static str),
    NotFound,
    Taken,
    Internal(String),
}

#[derive(Serialize)]
struct ErrorBody {
    error: &'static str,
}

impl From<postgres::Error> for ApiError {
    fn from(err: postgres::Error) -> Self {
        match err {
            postgres::Error::Database(DatabaseError {
                code: ErrorCode::UniqueViolation,
                ..
            }) => Self::Taken,
            err => Self::Internal(err.to_string()),
        }
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        let (status, message) = match self {
            Self::BadRequest(message) => (StatusCode::BAD_REQUEST, message),
            Self::NotFound => (StatusCode::NOT_FOUND, MSG_NOT_FOUND),
            Self::Taken => (StatusCode::CONFLICT, MSG_TAKEN),
            Self::Internal(err) => {
                tracing::error!(error = %err, "request failed");
                (StatusCode::INTERNAL_SERVER_ERROR, MSG_INTERNAL)
            }
        };
        (status, Json(ErrorBody { error: message })).into_response()
    }
}

#[tokio::main]
async fn main() -> Result<(), encore::Error> {
    let users = Router::new()
        .route("/users", get(list_users).post(create_user))
        .route(
            "/users/{id}",
            get(get_user).patch(update_user).delete(delete_user),
        );
    // The service receives the full path, its /users-rust prefix included.
    let users = users
        .route("/ping", get(bench::ping))
        .route("/json", get(bench::json_items))
        .route("/cpu", get(bench::cpu))
        .route("/sort", get(bench::sort))
        .route("/search", get(bench::search))
        .route("/image", get(bench::image))
        .route("/regex", get(bench::regex))
        .route("/parse", axum::routing::post(bench::parse));
    let app = Router::new().nest("/users-rust", users);
    encore::run(app).await
}
