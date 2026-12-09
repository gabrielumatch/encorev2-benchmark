use axum::body::Bytes;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::{Deserialize, Serialize};
use serde_json::json;

const MSG_BODY: &str =
    "body must be a JSON array of items with id, name, email, active, score and tags";

/// One element of the /parse body. Every field is required, with no
/// coercion.
#[derive(Deserialize)]
#[allow(dead_code)]
struct Item {
    id: i64,
    name: String,
    email: String,
    active: bool,
    score: f64,
    tags: Vec<String>,
}

#[derive(Serialize)]
struct ParseResult {
    count: usize,
    active: usize,
    tags: usize,
    #[serde(rename = "scoreSum")]
    score_sum: i64,
}

/// POST /users-rust/parse decodes a JSON array of items (the load test sends
/// 1,000, about 106 KB) into typed structs with serde_json, which checks
/// every field as it parses, and answers what it counted. It is the work
/// every API does with a request body.
pub async fn parse(body: Bytes) -> Response {
    let Ok(items) = serde_json::from_slice::<Vec<Item>>(&body) else {
        return (StatusCode::BAD_REQUEST, Json(json!({ "error": MSG_BODY }))).into_response();
    };
    let score: f64 = items.iter().map(|it| it.score).sum();
    Json(ParseResult {
        count: items.len(),
        active: items.iter().filter(|it| it.active).count(),
        tags: items.iter().map(|it| it.tags.len()).sum(),
        score_sum: score.round() as i64,
    })
    .into_response()
}
