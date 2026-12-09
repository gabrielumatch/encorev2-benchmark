/// xorshift32 with a fixed seed: every users-* service generates the same
/// numbers, so their sort and search results can be compared.
pub struct Rng(u32);

impl Rng {
    pub fn new() -> Self {
        Self(2463534242)
    }

    pub fn next(&mut self) -> u32 {
        let mut x = self.0;
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        self.0 = x;
        x
    }

    /// Returns n values in [0, 1000000).
    pub fn list(&mut self, n: usize) -> Vec<u32> {
        (0..n).map(|_| self.next() % 1000000).collect()
    }
}
