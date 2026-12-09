package bench

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
)

var logWords = []string{"get", "post", "users", "orders", "error", "ok", "timeout", "user", "id", "alice", "bob", "carol"}

// logText is the log text every users-* service builds once, from the
// shared xorshift32 sequence: about 100 KB of words, e-mail addresses and
// timestamps.
func logText() string {
	r := newRNG()
	var b strings.Builder
	for b.Len() < 100000 {
		switch r.next() % 4 {
		case 0:
			w := logWords[r.next()%12]
			n := r.next() % 1000
			fmt.Fprintf(&b, "%s%d@example%d.com ", w, n, r.next()%50)
		case 1:
			d := 1 + r.next()%28
			h := r.next() % 24
			fmt.Fprintf(&b, "2026-12-%02dT%d:%d:00Z ", d, h, r.next()%60)
		default:
			b.WriteString(logWords[r.next()%12])
			b.WriteByte(' ')
		}
	}
	return b.String()
}

var (
	logBody   = []byte(logText())
	emailExpr = regexp.MustCompile(`[a-z]+[0-9]*@[a-z]+[0-9]*\.com`)
	dateExpr  = regexp.MustCompile(`[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{1,2}:[0-9]{1,2}:[0-9]{2}Z`)
)

type regexResult struct {
	Bytes    int `json:"bytes"`
	Emails   int `json:"emails"`
	Dates    int `json:"dates"`
	Checksum int `json:"checksum"`
}

// Regex answers GET /users-go/regex: it finds every e-mail address and
// timestamp in the log text with the standard regexp package. Checksum: the
// sum of the match offsets.
func Regex(w http.ResponseWriter, r *http.Request) {
	res := regexResult{Bytes: len(logBody)}
	for _, m := range emailExpr.FindAllIndex(logBody, -1) {
		res.Emails++
		res.Checksum += m[0]
	}
	for _, m := range dateExpr.FindAllIndex(logBody, -1) {
		res.Dates++
		res.Checksum += m[0]
	}
	writeJSON(w, http.StatusOK, res)
}
