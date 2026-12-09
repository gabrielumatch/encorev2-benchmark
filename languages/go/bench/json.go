package bench

import (
	"net/http"
	"strconv"
)

type item struct {
	ID       int      `json:"id"`
	Username string   `json:"username"`
	Email    string   `json:"email"`
	Active   bool     `json:"active"`
	Tags     []string `json:"tags"`
}

type itemList struct {
	Count int    `json:"count"`
	Items []item `json:"items"`
}

// JSON answers GET /users-go/json. It builds 1000 objects on every request
// and serializes them: allocation and JSON encoding.
func JSON(w http.ResponseWriter, _ *http.Request) {
	items := make([]item, 0, 1000)
	for i := 1; i <= 1000; i++ {
		name := "user_" + strconv.Itoa(i)
		items = append(items, item{
			ID:       i,
			Username: name,
			Email:    name + "@example.com",
			Active:   i%2 == 0,
			Tags:     []string{"alpha", "beta"},
		})
	}
	writeJSON(w, http.StatusOK, itemList{Count: len(items), Items: items})
}
