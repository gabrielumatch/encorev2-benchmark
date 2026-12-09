use axum::extract::RawQuery;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;

const DEFAULT_N: u32 = 50000;
const MAX_N: u32 = 1000000;
const MSG_N: &str = "n must be an integer from 1 to 1000000";

/// GET /users-rust/cpu?n=N (default 50000) answers with the number of primes
/// up to N, counted by trial division: raw CPU work in the language. It runs
/// inline on the async worker like every other handler.
pub async fn cpu(RawQuery(query): RawQuery) -> Response {
    let raw =
        query
            .as_deref()
            .unwrap_or("")
            .split('&')
            .find_map(|pair| match pair.split_once('=') {
                Some(("n", v)) => Some(v),
                None if pair == "n" => Some(""),
                _ => None,
            });
    let n = match raw {
        None => DEFAULT_N,
        Some(s) => match parse_n(s) {
            Some(n) => n,
            None => {
                return (StatusCode::BAD_REQUEST, Json(json!({ "error": MSG_N }))).into_response()
            }
        },
    };
    Json(json!({ "n": n, "primes": count_primes(n) })).into_response()
}

fn parse_n(s: &str) -> Option<u32> {
    if s.is_empty() || s.len() > 7 || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok().filter(|n| (1..=MAX_N).contains(n))
}

fn count_primes(n: u32) -> u32 {
    (2..=n).filter(|&i| is_prime(i)).count() as u32
}

fn is_prime(i: u32) -> bool {
    if i % 2 == 0 {
        return i == 2;
    }
    let mut d = 3;
    while d * d <= i {
        if i % d == 0 {
            return false;
        }
        d += 2;
    }
    true
}
