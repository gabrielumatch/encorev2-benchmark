package bench

import (
	"net/http"
	"regexp"
	"strconv"
)

const (
	defaultN = 50000
	maxN     = 1000000
	msgN     = "n must be an integer from 1 to 1000000"
)

var nRe = regexp.MustCompile(`^[0-9]{1,7}$`)

// CPU answers GET /users-go/cpu?n=N (default 50000) with the number of primes
// up to N, counted by trial division: raw CPU work in the language.
func CPU(w http.ResponseWriter, r *http.Request) {
	n := defaultN
	if q := r.URL.Query(); q.Has("n") {
		s := q.Get("n")
		v, err := strconv.Atoi(s)
		if !nRe.MatchString(s) || err != nil || v < 1 || v > maxN {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgN})
			return
		}
		n = v
	}
	writeJSON(w, http.StatusOK, map[string]int{"n": n, "primes": countPrimes(n)})
}

func countPrimes(n int) int {
	count := 0
	for i := 2; i <= n; i++ {
		if isPrime(i) {
			count++
		}
	}
	return count
}

func isPrime(i int) bool {
	if i%2 == 0 {
		return i == 2
	}
	for d := 3; d*d <= i; d += 2 {
		if i%d == 0 {
			return false
		}
	}
	return true
}
