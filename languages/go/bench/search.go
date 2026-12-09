package bench

import "net/http"

const msgAlgoSearch = "algo must be linear, binary or hash"

type searchResult struct {
	Algo     string `json:"algo"`
	Size     int    `json:"size"`
	Queries  int    `json:"queries"`
	Found    int    `json:"found"`
	Checksum uint64 `json:"checksum"`
}

// Search answers GET /users-go/search?algo=linear|binary|hash (default
// linear). It builds a list and looks values up in it:
//
//   - linear: scans 10,000 pseudo-random numbers for each of 100 values, half
//     present and half absent. Checksum: the sum of the indices found.
//   - binary: binary search, written by hand, for 10,000 pseudo-random values
//     in the sorted list 0, 2, 4, ... (100,000 items). Checksum: the sum of
//     the indices found.
//   - hash: puts 100,000 pseudo-random numbers in the standard hash set
//     (map[uint32]struct{}) and looks up 10,000 more. Checksum: the sum of
//     the values found.
//
// The data is rebuilt on every request, and building it is part of the cost.
func Search(w http.ResponseWriter, r *http.Request) {
	algo := "linear"
	if q := r.URL.Query(); q.Has("algo") {
		algo = q.Get("algo")
	}
	var res searchResult
	switch algo {
	case "linear":
		res = searchLinear()
	case "binary":
		res = searchBinary()
	case "hash":
		res = searchHash()
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgAlgoSearch})
		return
	}
	res.Algo = algo
	writeJSON(w, http.StatusOK, res)
}

func searchLinear() searchResult {
	const size, queries = 10000, 100
	a := newRNG().list(size)
	res := searchResult{Size: size, Queries: queries}
	for q := 0; q < queries; q++ {
		var v uint32
		if q%2 == 0 {
			v = a[(q*97)%size] // present
		} else {
			v = uint32(1000000 + q) // absent: outside the generated range
		}
		for i := 0; i < size; i++ {
			if a[i] == v {
				res.Found++
				res.Checksum += uint64(i)
				break
			}
		}
	}
	return res
}

func searchBinary() searchResult {
	const size, queries = 100000, 10000
	a := make([]uint32, size)
	for i := range a {
		a[i] = uint32(i * 2)
	}
	r := newRNG()
	res := searchResult{Size: size, Queries: queries}
	for q := 0; q < queries; q++ {
		v := r.next() % (size * 2)
		lo, hi := 0, size-1
		for lo <= hi {
			mid := (lo + hi) / 2
			switch {
			case a[mid] == v:
				res.Found++
				res.Checksum += uint64(mid)
				lo = hi + 1
			case a[mid] < v:
				lo = mid + 1
			default:
				hi = mid - 1
			}
		}
	}
	return res
}

func searchHash() searchResult {
	const size, queries = 100000, 10000
	r := newRNG()
	set := make(map[uint32]struct{}, size)
	for i := 0; i < size; i++ {
		set[r.next()%1000000] = struct{}{}
	}
	res := searchResult{Size: size, Queries: queries}
	for q := 0; q < queries; q++ {
		v := r.next() % 1000000
		if _, ok := set[v]; ok {
			res.Found++
			res.Checksum += uint64(v)
		}
	}
	return res
}
