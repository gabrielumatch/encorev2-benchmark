// loadgen is the load client bm uses for requests ApacheBench cannot make:
// a body that changes per request (unique usernames), PATCH with a body,
// and one request per id. It runs -c workers on keep-alive connections and
// prints one JSON document with the request count, req/s and the latency
// percentiles, in the shape bm stores for ab.
//
//	loadgen -method POST -url 'http://host/users' -body '{"username":"u{n}"}' -c 10 -t 30 -ids-out ids.txt
//	loadgen -method PATCH -url 'http://host/users/{id}' -body '{"username":"x{w}{flip}"}' -ids ids.txt
//	loadgen -method DELETE -url 'http://host/users/{id}' -ids ids.txt -each
//
// Templates: {n} is a counter shared by all workers, {w} the worker index,
// {flip} 0 or 1, alternating per worker, and {id} the worker's id from -ids
// (with -each, the next id not yet used; the run ends when they run out).
package main

import (
	"bytes"
	"encoding/json"
	"flag"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type latency struct {
	Min, Avg, P50, P75, P90, P95, P99, Max float64
}

type result struct {
	Requests  int     `json:"requests"`
	RPS       float64 `json:"rps"`
	Failed    int     `json:"failed"`
	LatencyMs latency `json:"latencyMs"`
}

func (l latency) MarshalJSON() ([]byte, error) {
	return json.Marshal(map[string]float64{"min": l.Min, "avg": l.Avg, "p50": l.P50, "p75": l.P75, "p90": l.P90, "p95": l.P95, "p99": l.P99, "max": l.Max})
}

func main() {
	method := flag.String("method", "GET", "HTTP method")
	url := flag.String("url", "", "URL template")
	body := flag.String("body", "", "body template (JSON)")
	conc := flag.Int("c", 10, "concurrent workers")
	secs := flag.Int("t", 30, "seconds to run")
	idsIn := flag.String("ids", "", "file of ids, one per line")
	idsOut := flag.String("ids-out", "", "write the id of each created object (from the response's \"id\") here")
	each := flag.Bool("each", false, "send one request per id in -ids, then stop")
	flag.Parse()
	if *url == "" {
		fail("-url is required")
	}

	var ids []string
	if *idsIn != "" {
		data, err := os.ReadFile(*idsIn)
		if err != nil {
			fail(err.Error())
		}
		ids = strings.Fields(string(data))
		if len(ids) == 0 && *each {
			emit(result{})
			return
		}
		if len(ids) == 0 {
			fail("no ids in " + *idsIn)
		}
	}

	client := &http.Client{Transport: &http.Transport{MaxIdleConnsPerHost: *conc, MaxConnsPerHost: *conc}, Timeout: 30 * time.Second}
	var counter, next atomic.Int64
	deadline := time.Now().Add(time.Duration(*secs) * time.Second)
	lat := make([][]float64, *conc)
	failed := make([]int, *conc)
	created := make([][]string, *conc)
	var wg sync.WaitGroup
	start := time.Now()
	for w := range *conc {
		wg.Add(1)
		go func() {
			defer wg.Done()
			flip := 0
			for time.Now().Before(deadline) {
				id := ""
				if *each {
					i := next.Add(1) - 1
					if int(i) >= len(ids) {
						return
					}
					id = ids[i]
				} else if len(ids) > 0 {
					id = ids[w%len(ids)]
				}
				n := strconv.FormatInt(counter.Add(1), 10)
				fill := strings.NewReplacer("{n}", n, "{w}", strconv.Itoa(w), "{flip}", strconv.Itoa(flip), "{id}", id)
				flip ^= 1
				var rd io.Reader
				if *body != "" {
					rd = bytes.NewBufferString(fill.Replace(*body))
				}
				req, _ := http.NewRequest(*method, fill.Replace(*url), rd)
				if rd != nil {
					req.Header.Set("Content-Type", "application/json")
				}
				t := time.Now()
				resp, err := client.Do(req)
				if err != nil {
					failed[w]++
					continue
				}
				data, _ := io.ReadAll(resp.Body)
				resp.Body.Close()
				lat[w] = append(lat[w], float64(time.Since(t).Microseconds())/1000)
				if resp.StatusCode >= 300 {
					failed[w]++
				} else if *idsOut != "" {
					var obj struct {
						ID json.Number `json:"id"`
					}
					if json.Unmarshal(data, &obj) == nil && obj.ID != "" {
						created[w] = append(created[w], obj.ID.String())
					}
				}
			}
		}()
	}
	wg.Wait()
	elapsed := time.Since(start).Seconds()

	all := slices.Concat(lat...)
	slices.Sort(all)
	res := result{Requests: len(all)}
	for _, f := range failed {
		res.Failed += f
	}
	if len(all) > 0 {
		res.RPS = float64(len(all)) / elapsed
		at := func(p float64) float64 { return all[min(len(all)-1, int(p/100*float64(len(all))))] }
		var sum float64
		for _, v := range all {
			sum += v
		}
		res.LatencyMs = latency{Min: all[0], Avg: sum / float64(len(all)), P50: at(50), P75: at(75), P90: at(90), P95: at(95), P99: at(99), Max: all[len(all)-1]}
	}
	if *idsOut != "" {
		if err := os.WriteFile(*idsOut, []byte(strings.Join(slices.Concat(created...), "\n")), 0o644); err != nil {
			fail(err.Error())
		}
	}
	emit(res)
}

func emit(r result) {
	out, _ := json.Marshal(r)
	fmt.Println(string(out))
}

func fail(msg string) {
	fmt.Fprintln(os.Stderr, "loadgen:", msg)
	os.Exit(2)
}
