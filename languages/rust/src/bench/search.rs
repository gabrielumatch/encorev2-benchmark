use std::collections::HashSet;

use axum::extract::RawQuery;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::json;

use super::query::param;
use super::rng::Rng;

const MSG_ALGO: &str = "algo must be linear, binary or hash";

#[derive(Serialize)]
struct SearchResult {
    algo: &'static str,
    size: usize,
    queries: usize,
    found: u64,
    checksum: u64,
}

/// GET /users-rust/search?algo=linear|binary|hash (default linear) builds a
/// list and looks values up in it. The data is rebuilt on every request, and
/// building it is part of the cost.
pub async fn search(RawQuery(query): RawQuery) -> Response {
    let res = match param(query.as_deref(), "algo").unwrap_or("linear") {
        "linear" => search_linear(),
        "binary" => search_binary(),
        "hash" => search_hash(),
        _ => return (StatusCode::BAD_REQUEST, Json(json!({ "error": MSG_ALGO }))).into_response(),
    };
    Json(res).into_response()
}

/// Scans 10,000 pseudo-random numbers for each of 100 values, half present
/// and half absent. Checksum: the sum of the indices found.
fn search_linear() -> SearchResult {
    const SIZE: usize = 10000;
    const QUERIES: usize = 100;
    let a = Rng::new().list(SIZE);
    let mut res = SearchResult {
        algo: "linear",
        size: SIZE,
        queries: QUERIES,
        found: 0,
        checksum: 0,
    };
    for q in 0..QUERIES {
        // present : absent (outside the generated range)
        let v = if q % 2 == 0 {
            a[(q * 97) % SIZE]
        } else {
            (1000000 + q) as u32
        };
        for i in 0..SIZE {
            if a[i] == v {
                res.found += 1;
                res.checksum += i as u64;
                break;
            }
        }
    }
    res
}

/// Binary search, written by hand, for 10,000 pseudo-random values in the
/// sorted list 0, 2, 4, ... (100,000 items). Checksum: the sum of the indices
/// found.
fn search_binary() -> SearchResult {
    const SIZE: usize = 100000;
    const QUERIES: usize = 10000;
    let a: Vec<u32> = (0..SIZE as u32).map(|i| i * 2).collect();
    let mut r = Rng::new();
    let mut res = SearchResult {
        algo: "binary",
        size: SIZE,
        queries: QUERIES,
        found: 0,
        checksum: 0,
    };
    for _ in 0..QUERIES {
        let v = r.next() % (SIZE as u32 * 2);
        let (mut lo, mut hi) = (0i64, SIZE as i64 - 1);
        while lo <= hi {
            let mid = (lo + hi) / 2;
            let m = a[mid as usize];
            if m == v {
                res.found += 1;
                res.checksum += mid as u64;
                break;
            } else if m < v {
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
    }
    res
}

/// Puts 100,000 pseudo-random numbers in the standard HashSet (with its
/// default SipHash hasher) and looks up 10,000 more. Checksum: the sum of the
/// values found.
fn search_hash() -> SearchResult {
    const SIZE: usize = 100000;
    const QUERIES: usize = 10000;
    let mut r = Rng::new();
    let mut set = HashSet::with_capacity(SIZE);
    for _ in 0..SIZE {
        set.insert(r.next() % 1000000);
    }
    let mut res = SearchResult {
        algo: "hash",
        size: SIZE,
        queries: QUERIES,
        found: 0,
        checksum: 0,
    };
    for _ in 0..QUERIES {
        let v = r.next() % 1000000;
        if set.contains(&v) {
            res.found += 1;
            res.checksum += v as u64;
        }
    }
    res
}
