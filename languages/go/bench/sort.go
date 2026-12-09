package bench

import (
	"net/http"
	"slices"
	"strconv"
)

const (
	defaultSortN = 10000
	msgAlgoSort  = "algo must be merge or builtin"
)

type sortResult struct {
	Algo   string `json:"algo"`
	N      int    `json:"n"`
	First  uint32 `json:"first"`
	Middle uint32 `json:"middle"`
	Last   uint32 `json:"last"`
	Sorted bool   `json:"sorted"`
}

// Sort answers GET /users-go/sort?n=N&algo=merge|builtin (defaults 10000 and
// merge). It generates N pseudo-random numbers and sorts them:
//
//   - merge: a bottom-up merge sort written by hand, the same in every
//     service, so the language does all the work.
//   - builtin: the standard library's sort (slices.Sort, a pdqsort).
func Sort(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	n := defaultSortN
	if q.Has("n") {
		s := q.Get("n")
		v, err := strconv.Atoi(s)
		if !nRe.MatchString(s) || err != nil || v < 1 || v > maxN {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgN})
			return
		}
		n = v
	}
	algo := "merge"
	if q.Has("algo") {
		algo = q.Get("algo")
	}
	a := newRNG().list(n)
	switch algo {
	case "merge":
		a = mergeSort(a)
	case "builtin":
		slices.Sort(a)
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgAlgoSort})
		return
	}
	writeJSON(w, http.StatusOK, sortResult{
		Algo: algo, N: n, First: a[0], Middle: a[n/2], Last: a[n-1], Sorted: isSorted(a),
	})
}

// mergeSort sorts bottom-up: it merges runs of width 1, 2, 4, ... back and
// forth between a and one buffer, and returns whichever holds the result.
func mergeSort(a []uint32) []uint32 {
	n := len(a)
	src, dst := a, make([]uint32, n)
	for width := 1; width < n; width *= 2 {
		for lo := 0; lo < n; lo += 2 * width {
			mid := min(lo+width, n)
			hi := min(lo+2*width, n)
			i, j, k := lo, mid, lo
			for i < mid && j < hi {
				if src[i] <= src[j] {
					dst[k] = src[i]
					i++
				} else {
					dst[k] = src[j]
					j++
				}
				k++
			}
			for i < mid {
				dst[k] = src[i]
				i++
				k++
			}
			for j < hi {
				dst[k] = src[j]
				j++
				k++
			}
		}
		src, dst = dst, src
	}
	return src
}

func isSorted(a []uint32) bool {
	for i := 1; i < len(a); i++ {
		if a[i-1] > a[i] {
			return false
		}
	}
	return true
}
