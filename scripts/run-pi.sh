#!/bin/sh
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PORT=${PORT:-8765}

if command -v chromium >/dev/null 2>&1; then
  BROWSER=$(command -v chromium)
elif command -v chromium-browser >/dev/null 2>&1; then
  BROWSER=$(command -v chromium-browser)
else
  echo "Chromium is required. Install it with: sudo apt install chromium" >&2
  exit 1
fi

python3 -m http.server "$PORT" --bind 127.0.0.1 --directory "$ROOT" &
SERVER_PID=$!
cleanup() {
  kill "$SERVER_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

sleep 1
"$BROWSER" --kiosk --no-first-run --disable-infobars "http://127.0.0.1:$PORT"
