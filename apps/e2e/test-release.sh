#!/usr/bin/env bash
# Runs the scenarios against the release bundle `$1`, on a server and a database of their own. The
# other arguments go to Playwright, such as a scenario's name:
#   apps/e2e/test-release.sh "$(nix build --no-link --print-out-paths .#bundle)" create-task
set -euo pipefail
bundle=$1
shift
cd "$(dirname "${BASH_SOURCE[0]}")"

# In memory, so what other jobs write to the host's disk can't make PostgreSQL wait.
state=$(mktemp -d /dev/shm/studienbuch-e2e.XXXXXX)
finish() {
  status=$?
  [ -z "${bucket_pid:-}" ] || kill -KILL "$bucket_pid" 2>/dev/null || true
  stop_release
  if [ "$status" -ne 0 ]; then
    # Beside the failed scenarios' traces, which CI keeps.
    mkdir -p test-results && cp "$state/server.log" test-results/
    # CI shows the log's last 40 lines: the screens the failed tests ended on, or why no server started.
    if [ -n "${ready:-}" ]; then
      find test-results -name error-context.md -exec sed -n '/^# Page snapshot/,/^# Test source/p' {} + | tail -n 40
    else
      tail -n 30 "$state/server.log" >&3
    fi
  fi
  rm -rf "$state"
}
trap finish EXIT
# A failed start exits while its output still goes to the log, so `finish` prints to the real stderr.
exec 3>&2
export PHOTO_ACCOUNTS='*'
source ../../nix/start-bucket.sh "$state/garage"
source ../../nix/start-release.sh "$bundle" "$state" >"$state/server.log" 2>&1

E2E_ORIGIN=$origin node_modules/.bin/playwright test "$@"
