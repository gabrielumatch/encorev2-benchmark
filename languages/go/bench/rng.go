package bench

// rng is xorshift32 with a fixed seed: every users-* service generates the
// same numbers, so their sort and search results can be compared.
type rng struct{ x uint32 }

func newRNG() *rng { return &rng{x: 2463534242} }

func (r *rng) next() uint32 {
	r.x ^= r.x << 13
	r.x ^= r.x >> 17
	r.x ^= r.x << 5
	return r.x
}

// list returns n values in [0, 1000000).
func (r *rng) list(n int) []uint32 {
	a := make([]uint32, n)
	for i := range a {
		a[i] = r.next() % 1000000
	}
	return a
}
