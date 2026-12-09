#!/usr/bin/env bash
# A light load test of the benchmark endpoints, one service at a time, with
# ApacheBench (ab, preinstalled on macOS). Each run is short and has a fixed
# concurrency, so it doesn't saturate the machine.
#
#   bench/load.sh                      # every service and test
#   bench/load.sh users-go users-rust  # some services
#
#   SECONDS_PER_TEST=2 CONCURRENCY=10 CPU_N=10000 bench/load.sh
#
# Requests go straight to each service on the app port
# (http://127.0.0.1:4000/<svc>/<svc>/...), skipping the gateway, so the
# measurement is the service itself. Needs `encore run`.
set -euo pipefail

secs=${SECONDS_PER_TEST:-2}
conc=${CONCURRENCY:-10}
cpu_n=${CPU_N:-10000}
base=${BASE_URL:-http://127.0.0.1:4000}
root=$(cd "$(dirname "$0")/.." && pwd)
services=("$@")
[[ ${#services[@]} -gt 0 ]] || services=(users-go users-typescript users-python users-rust)
tests=(ping json "cpu?n=$cpu_n")

# rss_mb <svc>: resident memory of the service's own process, in MB.
rss_mb() {
  local svc=$1 pid=""
  case $svc in
    users-go | users-rust) pid=$(pgrep -f "/$svc/service-" | head -1 || true) ;;
    users-typescript) pid=$(pgrep -f "bun run index.ts" | head -1 || true) ;;
    users-python) pid=$(pgrep -f "Python main.py" | head -1 || true) ;;
  esac
  # The TypeScript and Python commands are generic: check the working directory.
  if [[ -n $pid && $svc != users-go && $svc != users-rust ]]; then
    lsof -a -d cwd -p "$pid" -Fn 2>/dev/null | grep -q "^n$root/$svc\$" || pid=""
  fi
  [[ -n $pid ]] && ps -o rss= -p "$pid" | awk '{printf "%.0f", $1/1024}' || echo "?"
}

printf '%-17s %-12s %10s %9s %8s %8s %7s\n' service test req/s mean_ms p50_ms p99_ms failed
for svc in "${services[@]}"; do
  for t in "${tests[@]}"; do
    url="$base/$svc/$svc/$t"
    ab -k -q -n 50 -c "$conc" "$url" >/dev/null 2>&1 || true # warm up
    out=$(ab -k -q -t "$secs" -n 10000000 -c "$conc" "$url" 2>&1 || true)
    rps=$(awk '/^Requests per second/ {print $4}' <<<"$out")
    mean=$(awk '/^Time per request.*\(mean\)$/ {print $4}' <<<"$out")
    p50=$(awk '$1 == "50%" {print $2}' <<<"$out")
    p99=$(awk '$1 == "99%" {print $2}' <<<"$out")
    failed=$(awk '/^Failed requests/ {print $3}' <<<"$out")
    non2xx=$(awk '/^Non-2xx responses/ {print $3}' <<<"$out")
    printf '%-17s %-12s %10s %9s %8s %8s %7s\n' "$svc" "${t%%\?*}" "$rps" "$mean" "$p50" "$p99" "$((${failed:-0} + ${non2xx:-0}))"
  done
  printf '%-17s %-12s %10s\n' "$svc" "rss_mb" "$(rss_mb "$svc")"
done
