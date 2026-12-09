package bench

import (
	"encoding/json"
	"io"
	"math"
	"net/http"
)

const msgBody = "body must be a JSON array of items with id, name, email, active, score and tags"

// parseItem is one element of the /parse body. The fields are pointers so a
// missing one is caught: encoding/json would leave a plain field at its
// zero value.
type parseItem struct {
	ID     *int64    `json:"id"`
	Name   *string   `json:"name"`
	Email  *string   `json:"email"`
	Active *bool     `json:"active"`
	Score  *float64  `json:"score"`
	Tags   *[]string `json:"tags"`
}

func (it parseItem) valid() bool {
	return it.ID != nil && it.Name != nil && it.Email != nil && it.Active != nil && it.Score != nil && it.Tags != nil
}

type parseResult struct {
	Count    int   `json:"count"`
	Active   int   `json:"active"`
	Tags     int   `json:"tags"`
	ScoreSum int64 `json:"scoreSum"` // rounded, so every language prints it the same
}

// Parse answers POST /users-go/parse: it decodes a JSON array of items (the
// load test sends 1,000, about 106 KB) into typed structs with
// encoding/json, checks that every field is there, and answers what it
// counted. It is the work every API does with a request body.
func Parse(w http.ResponseWriter, r *http.Request) {
	data, err := io.ReadAll(r.Body)
	if err != nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgBody})
		return
	}
	var items []*parseItem
	if err := json.Unmarshal(data, &items); err != nil || items == nil {
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgBody})
		return
	}
	var res parseResult
	var scoreSum float64
	for _, it := range items {
		if it == nil || !it.valid() || *it.Tags == nil {
			writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgBody})
			return
		}
		res.Count++
		if *it.Active {
			res.Active++
		}
		res.Tags += len(*it.Tags)
		scoreSum += *it.Score
	}
	res.ScoreSum = int64(math.Round(scoreSum))
	writeJSON(w, http.StatusOK, res)
}
