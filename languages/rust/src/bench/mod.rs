//! Benchmark endpoints, one file each. Every users-* service implements them
//! with the same behavior and output.

mod cpu;
mod image;
mod image;
mod json;
mod ping;
mod query;
mod rng;
mod search;
mod sort;

pub use cpu::cpu;
pub use image::image;
pub use image::image;
pub use json::json_items;
pub use ping::ping;
pub use search::search;
pub use sort::sort;
