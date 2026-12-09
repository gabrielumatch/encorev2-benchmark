"""xorshift32 with a fixed seed: every users-* service generates the same
numbers, so their sort and search results can be compared."""

MASK = 0xFFFFFFFF


class Rng:
    def __init__(self) -> None:
        self.x = 2463534242

    def next(self) -> int:
        x = self.x
        x ^= (x << 13) & MASK
        x ^= x >> 17
        x ^= (x << 5) & MASK
        self.x = x
        return x

    def list(self, n: int) -> list[int]:
        """Returns n values in [0, 1000000)."""
        return [self.next() % 1000000 for _ in range(n)]
