package bench

import "net/http"

// Ping answers GET /users-go/ping with {"ok":true}: the cost of the HTTP
// stack alone.
func Ping(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]bool{"ok": true})
}
