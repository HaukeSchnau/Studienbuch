# Starts the release bundle `$1` the way a host does, with environment variables only: PostgreSQL 18,
# `prepare`, `verify`, then `serve` until it is ready. nix/server-smoke.nix and
# apps/e2e/test-release.sh source it. Everything it writes stays in the directory `$2`. It sets
# `origin` and `server_pid`. The caller runs `stop_release` when it exits, also after a failed start.
bundle=$1
state=$2
fail() { echo "$*" >&2; exit 1; }
server_pid=
stop_release() {
  [ -z "$server_pid" ] || kill -KILL "$server_pid" 2>/dev/null || true
  pg_ctl --mode=immediate stop >/dev/null || true
}

# A socket only, so a build without the sandbox claims no port of its host.
export PGDATA=$state/postgres PGHOST=$state PGUSER=postgres
initdb --auth=trust --username=postgres --no-sync >/dev/null
pg_ctl --wait --timeout=60 --log="$state/postgres.log" \
  --options="-c listen_addresses= -c unix_socket_directories=$PGHOST -c fsync=off" start
createdb studienbuch

# HOST is the name in PUBLIC_URL: in a pull request's sandbox, whose one link has only an IPv6
# address, Node resolves localhost to ::1 alone.
export \
  HOST=localhost \
  PORT=$(bun -e 'const s = require("net").createServer().listen(0, "localhost", () => { console.log(s.address().port); s.close() })') \
  DATABASE_URL="postgresql:///studienbuch?host=$PGHOST&user=postgres" \
  STUDIENBUCH_ENVIRONMENT=preview \
  STUDIENBUCH_REVISION=throwaway-revision \
  STUDIENBUCH_DEMO_SCHOOL=seed
origin=http://localhost:$PORT
# Throwaway values for what `serve` refuses to start without. The secrets come from files, as a host
# hands them over.
printf '%s' throwaway-auth-secret-of-at-least-32-bytes >"$state/auth-secret"
printf '%s' throwaway-demo-key-seed-of-at-least-32-bytes >"$state/demo-key-seed"
export \
  PUBLIC_URL="$origin" \
  PASSKEY_RP_ID=localhost \
  AUTH_SECRET_FILE="$state/auth-secret" \
  DEMO_KEY_SEED_FILE="$state/demo-key-seed" \
  MAIL_URL=capture: \
  MAIL_FROM="Studienbuch <throwaway@localhost>"
# A dev shell names its own instance's list of deletions. A server with another database would write
# there, and the instance would take its own database for a restored backup and stay closed.
unset DELETIONS_S3_ENDPOINT DELETIONS_S3_REGION DELETIONS_S3_BUCKET \
  DELETIONS_S3_ACCESS_KEY_ID DELETIONS_S3_SECRET_ACCESS_KEY DELETIONS_ENCRYPTION_KEY
server=(bun --config=/dev/null --no-env-file "$bundle/server/main.mjs")

timeout 60 "${server[@]}" prepare || fail "prepare failed"
timeout 60 "${server[@]}" verify || fail "verify failed"

"${server[@]}" serve &
server_pid=$!
for _ in $(seq 60); do
  ready=$(bun -e 'const r = await fetch(process.argv[1], { signal: AbortSignal.timeout(5000) }); if (!r.ok) process.exit(1); console.log(await r.text())' "$origin/api/health/ready" 2>/dev/null) && break
  kill -0 "$server_pid" 2>/dev/null || fail "serve exited before it was ready"
  sleep 0.5
done
[ -n "$ready" ] || fail "not ready after 30 s"
