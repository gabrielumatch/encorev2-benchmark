#!/usr/bin/env bash
# Runs the same request sequence against one users-* service and prints each
# response's status and body, with ids, timestamps and the run token replaced,
# so the output of two services can be diffed.
#
#   bench/parity.sh users-go [base_url]    # base_url defaults to the api gateway, http://127.0.0.1:4000/api
set -euo pipefail
svc=${1:?usage: parity.sh <service> [base_url]}
base=${2:-http://127.0.0.1:4000/api}
u="$base/$svc/users"
run=$(od -An -N4 -tx4 /dev/urandom | tr -d " \n")

req() { # label method url [body]
  local label=$1 method=$2 url=$3 body=${4-}
  local args=(-sS -o /tmp/parity.$$ -w '%{http_code}' -X "$method" "$url")
  [[ -n $body ]] && args+=(-H 'Content-Type: application/json' --data "$body")
  local code; code=$(curl "${args[@]}")
  printf '%-28s %s %s\n' "$label" "$code" "$(cat /tmp/parity.$$)" \
    | sed -E "s/$run/RUN/g; s/\"id\":[0-9]+/\"id\":ID/g; s/[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+Z/TS/g"
}
trap 'rm -f /tmp/parity.$$' EXIT

id=$(curl -sS -X POST "$u" -H 'Content-Type: application/json' \
  --data "{\"username\":\"alice_$run\",\"password\":\"supersecret\"}" | sed -E 's/.*"id":([0-9]+).*/\1/')
echo "create alice                 (id captured)"
req "create duplicate"          POST "$u" "{\"username\":\"alice_$run\",\"password\":\"supersecret\"}"
req "create short username"     POST "$u" '{"username":"ab","password":"supersecret"}'
req "create bad username chars" POST "$u" '{"username":"bad name!","password":"supersecret"}'
req "create short password"     POST "$u" "{\"username\":\"bob_$run\",\"password\":\"short\"}"
req "create 73-byte password"   POST "$u" "{\"username\":\"bob_$run\",\"password\":\"$(printf 'x%.0s' {1..73})\"}"
req "create missing password"   POST "$u" "{\"username\":\"bob_$run\"}"
req "create null password"      POST "$u" "{\"username\":\"bob_$run\",\"password\":null}"
req "create not json"           POST "$u" 'not json'
req "create array body"         POST "$u" '[]'
req "create null body"          POST "$u" 'null'
req "create wrong type"         POST "$u" '{"username":5,"password":"supersecret"}'
req "create empty body"         POST "$u" ''
req "get"                       GET  "$u/$id"
req "get missing"               GET  "$u/999999999"
req "get id abc"                GET  "$u/abc"
req "get id 0"                  GET  "$u/0"
req "get id -1"                 GET  "$u/-1"
req "get id overflow"           GET  "$u/99999999999999999999"
# The list is the first 100 users by id, whatever else the database holds
# (bm load keeps 100 seeded users), so check its shape, not its contents.
printf '%-28s %s\n' "list shape" "$(curl -sS "$u" | node -e '
  const a = JSON.parse(require("fs").readFileSync(0, "utf8"));
  const keys = (u) => Object.keys(u).sort().join(",");
  const ok = Array.isArray(a) && a.length <= 100 && a.every((u, i) => keys(u) === "created_at,id,updated_at,username" && (i === 0 || a[i - 1].id < u.id));
  console.log(ok ? "at most 100, sorted by id" : "WRONG");')"
req "patch empty object"        PATCH "$u/$id" '{}'
req "patch bad username"        PATCH "$u/$id" '{"username":"x"}'
req "patch bad password"        PATCH "$u/$id" '{"password":"short"}'
req "patch not json"            PATCH "$u/$id" 'nope'
req "patch username"            PATCH "$u/$id" "{\"username\":\"alice2_$run\"}"
bob=$(curl -sS -X POST "$u" -H 'Content-Type: application/json' \
  --data "{\"username\":\"bob_$run\",\"password\":\"supersecret\"}" | sed -E 's/.*"id":([0-9]+).*/\1/')
req "patch to taken username"   PATCH "$u/$id" "{\"username\":\"bob_$run\"}"
req "patch password"            PATCH "$u/$id" '{"password":"anothersecret"}'
req "patch missing"             PATCH "$u/999999999" '{"password":"anothersecret"}'
req "delete"                    DELETE "$u/$id"
req "delete again"              DELETE "$u/$id"
req "get deleted"               GET  "$u/$id"
req "delete bob"                DELETE "$u/$bob"
