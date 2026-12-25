# Runs the bundle the way a host does, with environment variables only, against PostgreSQL 18:
# `prepare`, `verify`, `serve` until readiness reports the revision, the pages, the API's caching
# headers, then a clean SIGTERM.
{
  pkgs,
  sdk,
  bundle,
}:
let
  inherit (import ./toolchain.nix { inherit pkgs sdk; }) bun postgresql;
in
pkgs.runCommand "studienbuch-server-smoke"
  {
    nativeBuildInputs = [
      bun
      postgresql
      pkgs.curl
      pkgs.jq
    ];
  }
  ''
    set -euo pipefail
    trap stop_release EXIT
    source ${./start-release.sh} ${bundle} "$TMPDIR"
    get() { curl -sS --max-time 5 "$@"; }
    jq -e --arg revision "$STUDIENBUCH_REVISION" '.status == "ready" and .revision == $revision' <<<"$ready" >/dev/null \
      || fail "readiness reports $ready"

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

    # serve drains for up to 10 s.
    kill -TERM $server_pid
    for _ in $(seq 24); do
      kill -0 $server_pid 2>/dev/null || break
      sleep 0.5
    done
    kill -0 $server_pid 2>/dev/null && fail "serve still runs 12 s after SIGTERM"
    status=0
    wait $server_pid || status=$?
    [ $status -eq 0 ] || fail "serve exited with $status on SIGTERM"

    echo "$ready" > $out
  ''
