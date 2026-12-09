//! Benchmark endpoints, one file each. Every users-* service implements them
//! with the same behavior and output.

mod cpu;
mod json;
mod ping;

pub use cpu::cpu;
pub use json::json_items;
pub use ping::ping;
