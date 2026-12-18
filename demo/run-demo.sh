#!/usr/bin/env bash
# Handover Guard demo: audit the broken fixture site, swap in the fixed
# version on the same port (so the base URL is identical), audit again,
# and let the diff show what got resolved.
set -u

cd "$(dirname "$0")/.."
PORT="${PORT:-4173}"
BASE_URL="http://127.0.0.1:${PORT}/"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ]; then
    kill "$SERVER_PID" 2>/dev/null
    wait "$SERVER_PID" 2>/dev/null
    SERVER_PID=""
  fi
}
trap cleanup EXIT

wait_for_server() {
  node -e '
    const url = process.argv[1];
    const deadline = Date.now() + 10000;
    (async () => {
      while (Date.now() < deadline) {
        try {
          const res = await fetch(url);
          await res.text();
          process.exit(0);
        } catch {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      console.error("Server did not come up at " + url);
      process.exit(1);
    })();
  ' "$BASE_URL"
}

# Start from a clean state file so the demo diff is reproducible.
rm -f handover-state.json

echo "=== Run 1: fixtures/site-v1 (planted defects) ==="
node scripts/serve.mjs fixtures/site-v1 "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!
wait_for_server || exit 1
node scripts/audit.mjs "$BASE_URL" --label saray-table
echo "(exit code $? above: 1 is expected, v1 has failing checks)"
cleanup

echo ""
echo "=== Run 2: fixtures/site-v2 (all defects fixed, same URL) ==="
node scripts/serve.mjs fixtures/site-v2 "$PORT" >/dev/null 2>&1 &
SERVER_PID=$!
wait_for_server || exit 1
node scripts/audit.mjs "$BASE_URL" --label saray-table
echo "(exit code $? above: 0 is expected, v2 has no failing checks)"
cleanup

echo ""
echo "Demo done. Reports are under reports/, run history in handover-state.json."
