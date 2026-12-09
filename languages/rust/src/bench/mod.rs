//! Benchmark endpoints, one file each. Every users-* service implements them
//! with the same behavior and output.

mod cpu;
mod image;
mod json;
mod parse;
mod ping;
mod query;
mod regex;
mod rng;
mod search;
mod sort;

pub use cpu::cpu;
pub use image::image;
pub use json::json_items;
pub use parse::parse;
pub use ping::ping;
pub use regex::regex;
pub use search::search;
pub use sort::sort;
