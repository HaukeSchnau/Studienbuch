# Runs the bundle the way a host does, with environment variables only, against PostgreSQL 18 and
# Garage: `prepare`, `verify`, `serve` until readiness reports the revision, the pages, the API's
# caching headers, a blob there and back, then a clean SIGTERM.
{
  pkgs,
  sdk,
  bundle,
}:
let
  inherit (import ./toolchain.nix { inherit pkgs sdk; }) bun garage postgresql;
in
pkgs.runCommand "studienbuch-server-smoke"
  {
    nativeBuildInputs = [
      bun
      garage
      postgresql
      pkgs.curl
      pkgs.jq
      pkgs.openssl
    ];
  }
  ''
    set -euo pipefail
    fail() { echo "serverSmoke: $*" >&2; exit 1; }

    # A socket only, so a build without the sandbox claims no port of its host.
    export PGDATA=$TMPDIR/postgres PGHOST=$TMPDIR PGUSER=postgres
    initdb --auth=trust --username=postgres --no-sync >/dev/null
    pg_ctl --wait --timeout=60 --log=$TMPDIR/postgres.log \
      --options="-c listen_addresses= -c unix_socket_directories=$PGHOST -c fsync=off" start
    trap 'pg_ctl --mode=immediate stop >/dev/null' EXIT
    createdb studienbuch

    port() { bun -e 'const s = require("net").createServer().listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })'; }

    export \
      S3_ENDPOINT=http://127.0.0.1:$(port) \
      S3_REGION=garage \
      S3_BUCKET=smoke \
      S3_PREFIX=pr-1/ \
      S3_ACCESS_KEY_ID=GK31c2f218a2e44f485b94239e \
      S3_SECRET_ACCESS_KEY=b892c0665f0ada8a4755dae98baa3b133590e11dae3bcc1f9d769d67f16c3835
    cat > garage.toml <<GARAGE
    metadata_dir = "$TMPDIR/garage/meta"
    data_dir = "$TMPDIR/garage/data"
    db_engine = "sqlite"
    replication_factor = 1
    rpc_bind_addr = "127.0.0.1:$(port)"
    rpc_secret = "$(openssl rand -hex 32)"
    [s3_api]
    s3_region = "garage"
    api_bind_addr = "''${S3_ENDPOINT#http://}"
    GARAGE
    GARAGE_DEFAULT_ACCESS_KEY=$S3_ACCESS_KEY_ID GARAGE_DEFAULT_SECRET_KEY=$S3_SECRET_ACCESS_KEY \
      GARAGE_DEFAULT_BUCKET=$S3_BUCKET \
      garage -c garage.toml server --single-node --default-bucket 2>garage.log &
    bucket=$!
    trap 'kill -9 $bucket; pg_ctl --mode=immediate stop >/dev/null' EXIT

    export \
      HOST=127.0.0.1 \
      PORT=$(port) \
      DATABASE_URL="postgresql:///studienbuch?host=$PGHOST&user=postgres" \
      STUDIENBUCH_ENVIRONMENT=preview \
      STUDIENBUCH_REVISION=smoke-revision
    # Throwaway values for what `serve` refuses to start without. The secret comes from a file, as a
    # host hands it over.
    secret=serverSmoke-throwaway-auth-secret-of-at-least-32-bytes
    printf '%s' $secret > $TMPDIR/auth-secret
    export \
      PUBLIC_URL="http://localhost:$PORT" \
      PASSKEY_RP_ID=localhost \
      AUTH_SECRET_FILE=$TMPDIR/auth-secret \
      MAIL_URL=capture: \
      MAIL_FROM="Studienbuch <smoke@localhost>"
    server="bun --config=/dev/null --no-env-file ${bundle}/server/main.mjs"
    origin="http://$HOST:$PORT"
    get() { curl -sS --max-time 5 "$@"; }

    timeout 60 $server prepare || fail "prepare failed"
    timeout 60 $server verify || fail "verify failed"

    # The host restarts `serve` without `prepare`. On a dump restored onto the same PostgreSQL
    # server it must refuse until `prepare` ran and an operator opened it (ADR 0054), and then start
    # as usual below. `prepare` fails until then, so the host doesn't cut over.
    pg_dump --format=custom --file=$TMPDIR/night.dump studienbuch
    pg_restore --clean --if-exists --single-transaction --dbname=studienbuch $TMPDIR/night.dump
    refuses() {
      ! timeout 60 $server $1 2>$TMPDIR/refused || fail "$1 passed on a restored database"
      # The host shows no more than the last ten lines, which have to say what happened and what to do.
      tail -n 10 $TMPDIR/refused | grep -q "restored.*$2.*console restore open" \
        || fail "$1 stopped without saying why: $(cat $TMPDIR/refused)"
    }
    refuses serve "hasn't noticed"
    refuses prepare "stays closed"
    refuses prepare "stays closed"
    refuses serve "stays closed"
    timeout 60 $server console restore open --confirm || fail "restore open failed"
    timeout 60 $server prepare || fail "prepare failed on an opened database"

    $server serve &
    pid=$!
    for _ in $(seq 60); do
      get -f "$origin/api/health/ready" -o ready.json 2>/dev/null && break
      kill -0 $pid 2>/dev/null || fail "serve exited before it was ready"
      sleep 0.5
    done
    [ -f ready.json ] || fail "not ready after 30 s"
    jq -e '.status == "ready" and .revision == "smoke-revision"' ready.json >/dev/null \
      || fail "readiness reports $(cat ready.json)"

    # Each page is the file the bundle holds for it, from web/ and app/ beside server/, where main.ts
    # looks for them. Only a navigation, which accepts HTML, falls back to a single-page app's shell.
    while read -r path file; do
      get -f -H 'accept: text/html' "$origin$path" -o page.html || fail "GET $path failed"
      cmp -s page.html ${bundle}/$file || fail "GET $path did not answer $file"
    done <<'PAGES'
    / web/index.html
    /impressum web/impressum/index.html
    /console web/_shell.html
    /console/schools/7 web/_shell.html
    /app/ app/index.html
    /app/selbsttest app/index.html
    PAGES

    # The store dates every file 1970. Another release whose app/index.html has the same size must
    # not get a 304 for it, as it would with an ETag from size and mtime alone.
    index=${bundle}/app/index.html
    previous=$(printf '"%x-%x"' "$(stat -c %s $index)" "$(( $(stat -c %Y $index) * 1000 ))")
    revalidate() { get -o /dev/null -w '%{http_code}' -H 'accept: text/html' -H "if-none-match: $1" "$origin/app/"; }
    headers=$(get -D - -o /dev/null "$origin/app/" | tr -d '\r')
    etag=$(sed -n 's/^etag: //Ip' <<<"$headers")
    [ "$(revalidate "$previous")" = 200 ] || fail "/app/ answered 304 to $previous"
    [ "$(revalidate "$etag")" = 304 ] || fail "/app/ did not revalidate $etag"
    if grep -qi '^last-modified:' <<<"$headers"; then fail "/app/ sends Last-Modified"; fi
    grep -qix 'cache-control: no-cache' <<<"$headers" || fail "/app/ lost its own Cache-Control"

    # iOS's URL cache keeps every answer that doesn't forbid it, with the request's body and
    # Authorization header. So every API answer says no-store: refusals, unknown paths and other
    # spellings of known ones too.
    while read -r method path; do
      body=()
      [ "$method" = POST ] && body=(-H 'content-type: application/json' --data '{}')
      get -X "$method" "''${body[@]}" -D - -o /dev/null "$origin$path" | tr -d '\r' \
        | grep -ix 'cache-control: no-store' >/dev/null || fail "$method $path may be kept in a cache"
    done <<'API'
    GET /api/health/ready
    POST /api/auth/sign-in/email
    POST /api/auth/sign-up/email
    POST /api/rpc
    POST /api/sync/ticket
    GET /api/missing
    POST /API/auth/sign-in/email
    API

    # A blob of a student with a notebook: 64 KiB and the 28 bytes of its nonce and tag. The bearer is
    # the session's token with its signature, as Better Auth hands it out.
    head -c 65564 /dev/urandom > blob
    hash=$(sha256sum blob | cut -d' ' -f1)
    psql -q -v ON_ERROR_STOP=1 studienbuch <<SQL
    insert into auth_user (id, name, email, "emailVerified")
      values ('ada', 'Ada', 'ada@example.test', true);
    insert into auth_session (id, "userId", token, "expiresAt")
      values ('session', 'ada', 'smoke-token', now() + interval '1 day');
    insert into space (id, kind) values ('notebook', 'notebook');
    insert into space_member (space_id, account_id, role) values ('notebook', 'ada', 'owner');
    insert into sync_row (space_id, tbl, id, version, envelope, ct)
      values ('notebook', 'sealed', 'entry', 1, '{"blobs":["$hash"]}', 'x');
    SQL
    signature=$(printf smoke-token | openssl dgst -sha256 -hmac $secret -binary | base64)
    bearer="authorization: Bearer smoke-token.$signature"
    transfer() { get -w '%{http_code}' "$@" "$origin/api/blobs/$hash?space=notebook&at=2026-12-24T07:45:00.000Z"; }
    [ "$(transfer -o /dev/null -T blob)" = 401 ] || fail "a blob went up without a session"
    [ "$(transfer -o /dev/null -T blob -H "$bearer")" = 204 ] || fail "PUT of a blob failed: $(tail -5 garage.log)"
    [ "$(transfer -o back -H "$bearer")" = 200 ] || fail "GET of a blob failed"
    cmp -s blob back || fail "a blob came back changed"

    # serve drains for up to 10 s.
    kill -TERM $pid
    for _ in $(seq 24); do
      kill -0 $pid 2>/dev/null || break
      sleep 0.5
    done
    kill -0 $pid 2>/dev/null && fail "serve still runs 12 s after SIGTERM"
    status=0
    wait $pid || status=$?
    [ $status -eq 0 ] || fail "serve exited with $status on SIGTERM"

    cp ready.json $out
  ''
