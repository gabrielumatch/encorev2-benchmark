// A users CRUD API on net/http, stored in Postgres. Same contract as every
// users-* service (see the README at the app root).
//
//	GET    /users-go/users       list up to 100 users, by id
//	POST   /users-go/users       create one from {"username": "...", "password": "..."}
//	GET    /users-go/users/{id}  get one
//	PATCH  /users-go/users/{id}  update {"username": "...", "password": "..."}, either field optional
//	DELETE /users-go/users/{id}  delete one
//
// Benchmark endpoints (package bench, one file each):
//
//	GET    /users-go/ping        {"ok":true}
//	GET    /users-go/json        1000 generated objects, serialized
//	GET    /users-go/cpu?n=N     count primes <= N by trial division
//	GET    /users-go/sort        sort pseudo-random numbers (merge or builtin)
//	GET    /users-go/search      find values in a list (linear, binary or hash)
//	GET    /users-go/image       resize or blur an image
//	GET    /users-go/regex       find e-mails and timestamps in a log text
//	POST   /users-go/parse       decode and check a JSON body
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"log"
	"log/slog"
	"net/http"
	"regexp"
	"strconv"

	"golang.org/x/crypto/bcrypt"
	encore "sdk.encore.dev/v2"
	"sdk.encore.dev/v2/config"
	"sdk.encore.dev/v2/storage/postgres"
	"sdk.encore.dev/v2/storage/postgres/sqlerr"
	"users_go/bench"
)

const prefix = "/users-go/users"

// Encore provisions the database and applies ./migrations before starting.
var db = postgres.NewDatabase("users_go", postgres.DatabaseConfig{Migrations: "./migrations"})

// Settings is read from settings.config.toml.
type Settings struct {
	BcryptCost int `json:"bcrypt_cost"`
}

var settings = config.New[Settings]("settings")

// The columns of a user, with timestamps formatted by Postgres so every
// service returns byte-identical values.
const columns = `id, username,
	to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
	to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`

var (
	usernameRe = regexp.MustCompile(`^[A-Za-z0-9_.-]{3,32}$`)
	idRe       = regexp.MustCompile(`^[0-9]{1,19}$`)
)

const (
	msgBody     = "invalid request body"
	msgUsername = "username must be 3-32 characters: letters, digits, '_', '.' or '-'"
	msgPassword = "password must be 8-72 bytes"
	msgEmpty    = "nothing to update"
	msgID       = "invalid id"
	msgNotFound = "user not found"
	msgTaken    = "username already taken"
	msgInternal = "internal error"
)

type User struct {
	ID        int64  `json:"id"`
	Username  string `json:"username"`
	CreatedAt string `json:"created_at"`
	UpdatedAt string `json:"updated_at"`
}

type scanner interface{ Scan(dest ...any) error }

func scanUser(s scanner) (User, error) {
	var u User
	err := s.Scan(&u.ID, &u.Username, &u.CreatedAt, &u.UpdatedAt)
	return u, err
}

func main() {
	mux := http.NewServeMux()
	mux.HandleFunc("GET "+prefix, listUsers)
	mux.HandleFunc("POST "+prefix, createUser)
	mux.HandleFunc("GET "+prefix+"/{id}", getUser)
	mux.HandleFunc("PATCH "+prefix+"/{id}", updateUser)
	mux.HandleFunc("DELETE "+prefix+"/{id}", deleteUser)
	mux.HandleFunc("GET /users-go/ping", bench.Ping)
	mux.HandleFunc("GET /users-go/json", bench.JSON)
	mux.HandleFunc("GET /users-go/cpu", bench.CPU)
	mux.HandleFunc("GET /users-go/sort", bench.Sort)
	mux.HandleFunc("GET /users-go/search", bench.Search)
	mux.HandleFunc("GET /users-go/image", bench.Image)
	mux.HandleFunc("GET /users-go/regex", bench.Regex)
	mux.HandleFunc("POST /users-go/parse", bench.Parse)

	if err := encore.Run(mux); err != nil {
		log.Fatal(err)
	}
}

func listUsers(w http.ResponseWriter, r *http.Request) {
	rows, err := db.Query(r.Context(), "SELECT "+columns+" FROM users ORDER BY id LIMIT 100")
	if err != nil {
		internal(w, r, err)
		return
	}
	defer rows.Close()
	users := []User{}
	for rows.Next() {
		u, err := scanUser(rows)
		if err != nil {
			internal(w, r, err)
			return
		}
		users = append(users, u)
	}
	if err := rows.Err(); err != nil {
		internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, users)
}

func createUser(w http.ResponseWriter, r *http.Request) {
	in, ok := readInput(w, r)
	if !ok {
		return
	}
	if in.Username == nil || !usernameRe.MatchString(*in.Username) {
		writeError(w, http.StatusBadRequest, msgUsername)
		return
	}
	if in.Password == nil || !validPassword(*in.Password) {
		writeError(w, http.StatusBadRequest, msgPassword)
		return
	}
	hash, err := hashPassword(*in.Password)
	if err != nil {
		internal(w, r, err)
		return
	}
	u, err := scanUser(db.QueryRow(r.Context(),
		"INSERT INTO users (username, password_hash) VALUES ($1, $2) RETURNING "+columns,
		*in.Username, hash))
	if postgres.ErrCode(err) == sqlerr.UniqueViolation {
		writeError(w, http.StatusConflict, msgTaken)
		return
	} else if err != nil {
		internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, u)
}

func getUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	u, err := scanUser(db.QueryRow(r.Context(), "SELECT "+columns+" FROM users WHERE id = $1", id))
	if errors.Is(err, postgres.ErrNoRows) {
		writeError(w, http.StatusNotFound, msgNotFound)
		return
	} else if err != nil {
		internal(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, u)
}

func updateUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	in, ok := readInput(w, r)
	if !ok {
		return
	}
	if in.Username == nil && in.Password == nil {
		writeError(w, http.StatusBadRequest, msgEmpty)
		return
	}
	if in.Username != nil && !usernameRe.MatchString(*in.Username) {
		writeError(w, http.StatusBadRequest, msgUsername)
		return
	}
	if in.Password != nil && !validPassword(*in.Password) {
		writeError(w, http.StatusBadRequest, msgPassword)
		return
	}
	var hash *string
	if in.Password != nil {
		h, err := hashPassword(*in.Password)
		if err != nil {
			internal(w, r, err)
			return
		}
		hash = &h
	}
	// A field left out keeps its current value.
	u, err := scanUser(db.QueryRow(r.Context(),
		`UPDATE users SET username = COALESCE($2, username),
			password_hash = COALESCE($3, password_hash), updated_at = now()
		 WHERE id = $1 RETURNING `+columns,
		id, in.Username, hash))
	switch {
	case errors.Is(err, postgres.ErrNoRows):
		writeError(w, http.StatusNotFound, msgNotFound)
	case postgres.ErrCode(err) == sqlerr.UniqueViolation:
		writeError(w, http.StatusConflict, msgTaken)
	case err != nil:
		internal(w, r, err)
	default:
		writeJSON(w, http.StatusOK, u)
	}
}

func deleteUser(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	res, err := db.Exec(r.Context(), "DELETE FROM users WHERE id = $1", id)
	if err != nil {
		internal(w, r, err)
		return
	}
	if res.RowsAffected() == 0 {
		writeError(w, http.StatusNotFound, msgNotFound)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type input struct {
	Username *string `json:"username"`
	Password *string `json:"password"`
}

// readInput decodes a body that must be a single JSON object. Unknown fields
// are ignored, and a field that is null counts as absent.
func readInput(w http.ResponseWriter, r *http.Request) (input, bool) {
	var raw json.RawMessage
	var in input
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	if err := dec.Decode(&raw); err != nil || dec.More() ||
		!bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{")) || json.Unmarshal(raw, &in) != nil {
		writeError(w, http.StatusBadRequest, msgBody)
		return in, false
	}
	return in, true
}

func validPassword(p string) bool { return len(p) >= 8 && len(p) <= 72 }

func hashPassword(p string) (string, error) {
	h, err := bcrypt.GenerateFromPassword([]byte(p), settings.Get().BcryptCost)
	return string(h), err
}

func pathID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	s := r.PathValue("id")
	id, err := strconv.ParseInt(s, 10, 64)
	if !idRe.MatchString(s) || err != nil || id < 1 {
		writeError(w, http.StatusBadRequest, msgID)
		return 0, false
	}
	return id, true
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	var buf bytes.Buffer
	if err := json.NewEncoder(&buf).Encode(v); err != nil {
		http.Error(w, msgInternal, http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	// A known length, as the other services send: without it, net/http
	// sends bodies over 4 KB (the user list) chunked.
	w.Header().Set("Content-Length", strconv.Itoa(buf.Len()))
	w.WriteHeader(status)
	_, _ = w.Write(buf.Bytes())
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func internal(w http.ResponseWriter, r *http.Request, err error) {
	slog.ErrorContext(r.Context(), "request failed", "error", err)
	writeError(w, http.StatusInternalServerError, msgInternal)
}
