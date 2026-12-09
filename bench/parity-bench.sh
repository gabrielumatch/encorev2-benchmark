#!/usr/bin/env bash
# Prints status and body (a checksum for /json) of the benchmark endpoints of
# one users-* service, so two services can be diffed.
#
#   bench/parity-bench.sh users-go [base_url]   # default: the api gateway
set -euo pipefail
svc=${1:?usage: parity-bench.sh <service> [base_url]}
base=${2:-http://127.0.0.1:4000/api}/$svc

req() { # label path
  local code body
  body=$(curl -sS -w '\n%{http_code}' "$base$2")
  code=${body##*$'\n'}; body=${body%$'\n'*}
  printf '%-18s %s %s\n' "$1" "$code" "$body"
}
req "ping"            /ping
printf '%-18s %s\n'   "json md5" "$(curl -sS "$base/json" | tr -d '\n' | md5)"
printf '%-18s %s\n'   "json head" "$(curl -sS "$base/json" 2>/dev/null | head -c 120)"
req "cpu default"     /cpu
req "cpu n=10"        "/cpu?n=10"
req "cpu n=1"         "/cpu?n=1"
req "cpu n=2"         "/cpu?n=2"
req "cpu n=1000000"   "/cpu?n=1000000"
req "cpu n=0"         "/cpu?n=0"
req "cpu n=1000001"   "/cpu?n=1000001"
req "cpu n=abc"       "/cpu?n=abc"
req "cpu n="          "/cpu?n="
req "cpu n=-5"        "/cpu?n=-5"
req "sort default"      /sort
req "sort merge n=1"    "/sort?n=1&algo=merge"
req "sort merge n=7"    "/sort?n=7&algo=merge"
req "sort builtin"      "/sort?algo=builtin"
req "sort merge 100k"   "/sort?n=100000&algo=merge"
req "sort builtin 100k" "/sort?n=100000&algo=builtin"
req "sort n=0"          "/sort?n=0"
req "sort algo=quick"   "/sort?algo=quick"
req "sort algo="        "/sort?algo="
req "search default"    /search
req "search binary"     "/search?algo=binary"
req "search hash"       "/search?algo=hash"
req "search algo=x"     "/search?algo=x"
# Bun resizes with its native Bun.Image, which rounds differently from the
# hand-written resize of the others, so resize compares everything but the
# pixel checksum and hash. Blur is hand-written everywhere and compared whole.
req_resize() { # label path
  req "$1" "$2" | sed -E 's/"checksum":[0-9]+,"hash":[0-9]+/"checksum":(varies),"hash":(varies)/'
}
req_resize "image default" /image
req_resize "image resize"  "/image?op=resize"
req "image blur"        "/image?op=blur"
req "image op=x"        "/image?op=x"
req "image op="         "/image?op="
req "regex"             /regex
post() { # label body
  local code body
  body=$(curl -sS -w '\n%{http_code}' -X POST -H 'content-type: application/json' --data-binary "$2" "$base/parse")
  code=${body##*$'\n'}; body=${body%$'\n'*}
  printf '%-18s %s %s\n' "$1" "$code" "$body"
}
item='{"id":1,"name":"a","email":"a@example.com","active":true,"score":2.5,"tags":["x","y"]}'
post "parse two"         "[$item,$item]"
post "parse empty"       '[]'
post "parse object"      '{}'
post "parse null"        'null'
post "parse not json"    'nope'
post "parse null item"   '[null]'
post "parse id string"   '[{"id":"1","name":"a","email":"e","active":true,"score":1,"tags":[]}]'
post "parse id float"    '[{"id":1.5,"name":"a","email":"e","active":true,"score":1,"tags":[]}]'
post "parse no tags"     '[{"id":1,"name":"a","email":"e","active":true,"score":1}]'
post "parse active 1"    '[{"id":1,"name":"a","email":"e","active":1,"score":1,"tags":[]}]'
post "parse tag number"  '[{"id":1,"name":"a","email":"e","active":true,"score":1,"tags":[1]}]'
post "parse extra field" '[{"id":1,"name":"a","email":"e","active":true,"score":1,"tags":[],"x":0}]'
