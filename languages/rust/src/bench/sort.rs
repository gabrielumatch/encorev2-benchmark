use axum::extract::RawQuery;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::json;

use super::query::param;
use super::rng::Rng;

const DEFAULT_N: usize = 10000;
const MAX_N: usize = 1000000;
const MSG_N: &str = "n must be an integer from 1 to 1000000";
const MSG_ALGO: &str = "algo must be merge or builtin";

/// A struct, not `json!`, so the keys keep this order (as in every service).
#[derive(Serialize)]
struct SortResult<'a> {
    algo: &'a str,
    n: usize,
    first: u32,
    middle: u32,
    last: u32,
    sorted: bool,
}

/// GET /users-rust/sort?n=N&algo=merge|builtin (defaults 10000 and merge)
/// generates N pseudo-random numbers and sorts them:
///
/// - merge: a bottom-up merge sort written by hand, the same in every
///   service, so the language does all the work.
/// - builtin: the standard library's `sort_unstable` (a pdqsort).
pub async fn sort(RawQuery(query): RawQuery) -> Response {
    let n = match param(query.as_deref(), "n") {
        None => DEFAULT_N,
        Some(s) => match parse_n(s) {
            Some(n) => n,
            None => return bad_request(MSG_N),
        },
    };
    let algo = param(query.as_deref(), "algo").unwrap_or("merge");
    let mut a = Rng::new().list(n);
    match algo {
        "merge" => a = merge_sort(a),
        "builtin" => a.sort_unstable(),
        _ => return bad_request(MSG_ALGO),
    }
    Json(SortResult {
        algo,
        n,
        first: a[0],
        middle: a[n / 2],
        last: a[n - 1],
        sorted: a.windows(2).all(|w| w[0] <= w[1]),
    })
    .into_response()
}

/// Sorts bottom-up: merges runs of width 1, 2, 4, ... back and forth between
/// `a` and one buffer, and returns whichever holds the result.
fn merge_sort(a: Vec<u32>) -> Vec<u32> {
    let n = a.len();
    let mut src = a;
    let mut dst = vec![0u32; n];
    let mut width = 1;
    while width < n {
        let mut lo = 0;
        while lo < n {
            let mid = (lo + width).min(n);
            let hi = (lo + 2 * width).min(n);
            let (mut i, mut j, mut k) = (lo, mid, lo);
            while i < mid && j < hi {
                if src[i] <= src[j] {
                    dst[k] = src[i];
                    i += 1;
                } else {
                    dst[k] = src[j];
                    j += 1;
                }
                k += 1;
            }
            while i < mid {
                dst[k] = src[i];
                i += 1;
                k += 1;
            }
            while j < hi {
                dst[k] = src[j];
                j += 1;
                k += 1;
            }
            lo += 2 * width;
        }
        std::mem::swap(&mut src, &mut dst);
        width *= 2;
    }
    src
}

fn parse_n(s: &str) -> Option<usize> {
    if s.is_empty() || s.len() > 7 || !s.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    s.parse().ok().filter(|n| (1..=MAX_N).contains(n))
}

fn bad_request(message: &str) -> Response {
    (StatusCode::BAD_REQUEST, Json(json!({ "error": message }))).into_response()
}
