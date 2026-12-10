#!/usr/bin/env bash
# Takes the README's picture of the dashboard (docs/img/dashboard.png) from
# the static snapshot in out/ (a BENCH_STATIC=1 build), served under its base
# path, as it appears on GitHub Pages. The Pages workflow runs it on every
# push to main.
#
#   scripts/screenshot.sh <base path> [png]   e.g. scripts/screenshot.sh /encorev2-benchmark
set -euo pipefail
base=${1:?usage: screenshot.sh <base path> [png]}
here=$(cd "$(dirname "$0")/.." && pwd)
png=${2:-$here/../docs/img/dashboard.png}
port=${PORT:-8765}

chrome=""
for c in google-chrome google-chrome-stable chromium "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"; do
  if command -v "$c" >/dev/null 2>&1 || [ -x "$c" ]; then chrome=$c; break; fi
done
[ -n "$chrome" ] || { echo "screenshot.sh: Chrome or Chromium not found" >&2; exit 1; }
[ -f "$here/out/index.html" ] || { echo "screenshot.sh: no out/index.html; build with BENCH_STATIC=1 first" >&2; exit 1; }

site=$(mktemp -d)
# Stop the server and keep the script's own exit status, not the server's 143.
trap 'rc=$?; kill "$server" 2>/dev/null || true; wait "$server" 2>/dev/null || true; rm -rf "$site"; exit $rc' EXIT
mkdir -p "$site$(dirname "$base")"
cp -R "$here/out" "$site$base"
python3 -m http.server "$port" --bind 127.0.0.1 --directory "$site" >/dev/null 2>&1 &
server=$!
for _ in $(seq 50); do curl -fs -o /dev/null "http://127.0.0.1:$port$base/" && break; sleep 0.1; done

# 1440×1500 at 2× (2880×3000 pixels): the leaderboard down to the CRUD rows.
"$chrome" --headless=new --no-sandbox --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=1440,1500 --virtual-time-budget=8000 \
  --screenshot="$png" "http://127.0.0.1:$port$base/" 2>/dev/null
echo "wrote $png" >&2
