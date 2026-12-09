use ::image::imageops::{self, FilterType};
use ::image::{ImageBuffer, Rgb};
use axum::extract::RawQuery;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde::Serialize;
use serde_json::json;

use super::query::param;

// The source image: 320×240 RGB, 3 bytes per pixel, from a fixed formula, so
// every service builds the same pixels without a file or a library.
const SRC_W: usize = 320;
const SRC_H: usize = 240;
const RESIZE_W: usize = 200;
const RESIZE_H: usize = 150;
const MSG_OP: &str = "op must be resize or blur";

/// A struct, not `json!`, so the keys keep this order (as in every service).
#[derive(Serialize)]
struct ImageResult<'a> {
    op: &'a str,
    width: usize,
    height: usize,
    checksum: u64,
    hash: u32,
}

/// GET /users-rust/image?op=resize|blur (default resize) builds the source
/// image and processes it:
///
/// - resize: bilinear scaling to 200×150 with the `image` crate
///   (`imageops::resize`, `FilterType::Triangle`), the crate a Rust service
///   would use. Its rounding differs from the hand-written resize, so its
///   checksum and hash do too.
/// - blur: a 3×3 box blur over the whole image, edges clamped, by hand with
///   integer arithmetic as in every service.
///
/// checksum is the sum of the output bytes, hash their FNV-1a (32-bit).
pub async fn image(RawQuery(query): RawQuery) -> Response {
    let op = param(query.as_deref(), "op").unwrap_or("resize");
    let src = source_image();
    let (out, width, height) = match op {
        "resize" => (resize_native(src, RESIZE_W, RESIZE_H), RESIZE_W, RESIZE_H),
        "blur" => (box_blur(&src), SRC_W, SRC_H),
        _ => return (StatusCode::BAD_REQUEST, Json(json!({ "error": MSG_OP }))).into_response(),
    };
    let mut checksum: u64 = 0;
    let mut hash: u32 = 2166136261;
    for &b in &out {
        checksum += b as u64;
        hash = (hash ^ b as u32).wrapping_mul(16777619);
    }
    Json(ImageResult {
        op,
        width,
        height,
        checksum,
        hash,
    })
    .into_response()
}

fn source_image() -> Vec<u8> {
    let mut src = vec![0u8; SRC_W * SRC_H * 3];
    for y in 0..SRC_H {
        for x in 0..SRC_W {
            for c in 0..3 {
                src[(y * SRC_W + x) * 3 + c] =
                    ((x * 31 + y * 17 + c * 85 + ((x * y) >> 4)) & 255) as u8;
            }
        }
    }
    src
}

/// Scales raw RGB pixels with the crate's bilinear (Triangle) filter.
fn resize_native(src: Vec<u8>, w2: usize, h2: usize) -> Vec<u8> {
    let img: ImageBuffer<Rgb<u8>, Vec<u8>> =
        ImageBuffer::from_raw(SRC_W as u32, SRC_H as u32, src).expect("source size matches");
    imageops::resize(&img, w2 as u32, h2 as u32, FilterType::Triangle).into_raw()
}

/// The hand-written bilinear resize, kept to compare with `resize_native`,
/// which the endpoint uses.
#[allow(dead_code)]
fn resize(src: &[u8], w2: usize, h2: usize) -> Vec<u8> {
    let mut out = vec![0u8; w2 * h2 * 3];
    for dy in 0..h2 {
        let sy = dy * (SRC_H - 1) * 256 / (h2 - 1);
        let (y0, fy) = (sy >> 8, (sy & 255) as u32);
        let y1 = (y0 + 1).min(SRC_H - 1);
        for dx in 0..w2 {
            let sx = dx * (SRC_W - 1) * 256 / (w2 - 1);
            let (x0, fx) = (sx >> 8, (sx & 255) as u32);
            let x1 = (x0 + 1).min(SRC_W - 1);
            for c in 0..3 {
                let p00 = src[(y0 * SRC_W + x0) * 3 + c] as u32;
                let p10 = src[(y0 * SRC_W + x1) * 3 + c] as u32;
                let p01 = src[(y1 * SRC_W + x0) * 3 + c] as u32;
                let p11 = src[(y1 * SRC_W + x1) * 3 + c] as u32;
                let v = p00 * (256 - fx) * (256 - fy)
                    + p10 * fx * (256 - fy)
                    + p01 * (256 - fx) * fy
                    + p11 * fx * fy;
                out[(dy * w2 + dx) * 3 + c] = (v >> 16) as u8;
            }
        }
    }
    out
}

fn box_blur(src: &[u8]) -> Vec<u8> {
    let mut out = vec![0u8; src.len()];
    for y in 0..SRC_H as isize {
        for x in 0..SRC_W as isize {
            for c in 0..3 {
                let mut s: u32 = 0;
                for ky in -1..=1isize {
                    let yy = (y + ky).clamp(0, SRC_H as isize - 1) as usize;
                    for kx in -1..=1isize {
                        let xx = (x + kx).clamp(0, SRC_W as isize - 1) as usize;
                        s += src[(yy * SRC_W + xx) * 3 + c] as u32;
                    }
                }
                out[(y as usize * SRC_W + x as usize) * 3 + c] = (s / 9) as u8;
            }
        }
    }
    out
}
