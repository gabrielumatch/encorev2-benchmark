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
