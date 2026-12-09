use axum::Json;
use serde_json::{json, Value};

/// GET /users-rust/ping answers {"ok":true}: the cost of the HTTP stack alone.
pub async fn ping() -> Json<Value> {
    Json(json!({ "ok": true }))
}
