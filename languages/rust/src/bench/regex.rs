use std::fmt::Write;
use std::sync::LazyLock;

use axum::Json;
use serde::Serialize;

use super::rng::Rng;

const WORDS: [&str; 12] = [
    "get", "post", "users", "orders", "error", "ok", "timeout", "user", "id", "alice", "bob",
    "carol",
];

/// The log text every users-* service builds once, from the shared
/// xorshift32 sequence: about 100 KB of words, e-mail addresses and
/// timestamps.
fn log_text() -> String {
    let mut r = Rng::new();
    let mut text = String::new();
    while text.len() < 100000 {
        match r.next() % 4 {
            0 => {
                let w = WORDS[(r.next() % 12) as usize];
                let n = r.next() % 1000;
                let _ = write!(text, "{w}{n}@example{}.com ", r.next() % 50);
            }
            1 => {
                let d = 1 + r.next() % 28;
                let h = r.next() % 24;
                let _ = write!(text, "2026-12-{d:02}T{h}:{}:00Z ", r.next() % 60);
            }
            _ => {
                text.push_str(WORDS[(r.next() % 12) as usize]);
                text.push(' ');
            }
        }
    }
    text
}

static TEXT: LazyLock<String> = LazyLock::new(log_text);
static EMAIL: LazyLock<regex::Regex> =
    LazyLock::new(|| regex::Regex::new(r"[a-z]+[0-9]*@[a-z]+[0-9]*\.com").unwrap());
static DATE: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{1,2}:[0-9]{1,2}:[0-9]{2}Z").unwrap()
});

#[derive(Serialize)]
pub struct RegexResult {
    bytes: usize,
    emails: usize,
    dates: usize,
    checksum: usize,
}

/// GET /users-rust/regex finds every e-mail address and timestamp in the log
/// text with the regex crate. Checksum: the sum of the match offsets.
pub async fn regex() -> Json<RegexResult> {
    let mut res = RegexResult {
        bytes: TEXT.len(),
        emails: 0,
        dates: 0,
        checksum: 0,
    };
    for m in EMAIL.find_iter(&TEXT) {
        res.emails += 1;
        res.checksum += m.start();
    }
    for m in DATE.find_iter(&TEXT) {
        res.dates += 1;
        res.checksum += m.start();
    }
    Json(res)
}
