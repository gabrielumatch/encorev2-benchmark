#!/usr/bin/env bash
# A light load test of the benchmark endpoints, one service at a time, with
# ApacheBench (ab, preinstalled on macOS). Each run is short and has a fixed
# concurrency, so it doesn't saturate the machine.
#
#   bench/load.sh                      # every service and test
#   bench/load.sh users-go users-rust  # some services
#
#   SECONDS_PER_TEST=30 CONCURRENCY=10 CPU_N=10000 bench/load.sh
#
# Requests go straight to each service on the app port
# (http://127.0.0.1:4000/<svc>/<svc>/...), skipping the gateway, so the
# measurement is the service itself. Needs `encore run`.
set -euo pipefail

secs=${SECONDS_PER_TEST:-30}
conc=${CONCURRENCY:-10}
cpu_n=${CPU_N:-10000}
base=${BASE_URL:-http://127.0.0.1:4000}
root=$(cd "$(dirname "$0")/.." && pwd)
services=("$@")
[[ ${#services[@]} -gt 0 ]] || services=(users-go users-bun users-node users-python users-rust)
tests=(ping json "cpu?n=$cpu_n")

# rss_mb <svc>: resident memory of the service's own process, in MB.
rss_mb() {
  local svc=$1 pid=""
  case $svc in
    users-go | users-rust) pid=$(pgrep -f "/$svc/service-" | head -1 || true) ;;
    users-bun) pid=$(pgrep -f "bun run index.ts" | head -1 || true) ;;
    users-node) pid=$(pgrep -f "node index.ts" | head -1 || true) ;;
    users-python) pid=$(pgrep -f "Python main.py" | head -1 || true) ;;
  esac
  # The Bun, Node and Python commands are generic: check the working directory.
  if [[ -n $pid && $svc != users-go && $svc != users-rust ]]; then
    lsof -a -d cwd -p "$pid" -Fn 2>/dev/null | grep -q "^n$root/languages/${svc#users-}\$" || pid=""
  fi
  [[ -n $pid ]] && ps -o rss= -p "$pid" | awk '{printf "%.0f", $1/1024}' || echo "?"
}

# ab's own percentile table rounds to whole milliseconds, which hides
# everything below 1 ms. Its CSV export (-e) keeps fractions: one row per
# percentage served, 0-100, with the time in ms.
csv=$(mktemp)
trap 'rm -f "$csv"' EXIT
pct() { awk -F, -v p="$1" '$1 == p {printf "%.2f", $2}' "$csv"; }

fmt='%-17s %-5s %9s %7s %7s %7s %7s %7s %7s %7s %7s %5s\n'
printf "$fmt" service test req/s min avg p50 p75 p90 p95 p99 max fail
for svc in "${services[@]}"; do
  for t in "${tests[@]}"; do
    url="$base/$svc/$svc/$t"
    ab -k -q -n 50 -c "$conc" "$url" >/dev/null 2>&1 || true # warm up
    out=$(ab -k -q -t "$secs" -n 10000000 -c "$conc" -e "$csv" "$url" 2>&1 || true)
    rps=$(awk '/^Requests per second/ {printf "%.0f", $4}' <<<"$out")
    avg=$(awk '/^Time per request.*\(mean\)$/ {printf "%.2f", $4}' <<<"$out")
    failed=$(awk '/^Failed requests/ {print $3}' <<<"$out")
    non2xx=$(awk '/^Non-2xx responses/ {print $3}' <<<"$out")
    printf "$fmt" "$svc" "${t%%\?*}" "$rps" "$(pct 0)" "$avg" "$(pct 50)" "$(pct 75)" \
      "$(pct 90)" "$(pct 95)" "$(pct 99)" "$(pct 100)" "$((${failed:-0} + ${non2xx:-0}))"
  done
  printf '%-17s %-5s %9s\n' "$svc" "rss" "$(rss_mb "$svc") MB"
done
echo "latencies in ms; min is ab's 0% row, max its 100% row"
