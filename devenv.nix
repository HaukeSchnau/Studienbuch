# One dev instance per worktree (ADR 0006). Each worktree has its own block of ports, derived from
# its path, and strictPorts in devenv.yaml makes `devenv up` fail rather than move to a port another
# worktree may hold next. The server is the one origin: it proxies `/` and `/console` to Vite and
# `/app` to Metro, as a release serves their builds. It takes the same variables as a release (ADR
# 0004).
{
  pkgs,
  lib,
  config,
  inputs,
  ...
}:
let
  toolchain = import ./nix/toolchain.nix {
    inherit pkgs;
    sdk = inputs.projectSdk;
  };
  root = config.devenv.root;
  worktree = baseNameOf root;
  # 1000 blocks of 10 below Linux's ephemeral ports (32768 and up).
  pathHash = lib.fromHexString (builtins.substring 0 7 (builtins.hashString "sha256" root));
  block = 20000 + 10 * lib.mod pathHash 1000;
  state = config.env.DEVENV_STATE;
  port = name: toString config.processes.${name}.ports.http.value;
  origin = name: "http://127.0.0.1:${port name}";
  # Garage listens on 127.0.0.1 only, so fixed keys for these buckets are fine.
  bucket = "studienbuch";
  # The list of deletions, apart from the photos as on beta (ADR 0059).
  deletionsBucket = "studienbuch-deletions";
  # devenv's Garage module binds RPC to every interface, with its default secret. This copy of its
  # config binds it to 127.0.0.1 like the S3 and admin APIs. Delete it once the module does that.
  garageConfig = pkgs.runCommand "garage.toml" { } ''
    sed 's/^rpc_bind_addr = "\[::\]:/rpc_bind_addr = "127.0.0.1:/' ${config.env.GARAGE_CONFIG_FILE} > $out
    grep -q '^rpc_bind_addr = "127.0.0.1:' $out
  '';
  key = {
    id = "GK57d1e2b00c40000000000001";
    secret = "57d1e2b00c400000000000000000000000000000000000000000000000000001";
  };
  deletionsKey = {
    id = "GK57d1e2b00c40000000000002";
    secret = "57d1e2b00c400000000000000000000000000000000000000000000000000002";
    # 32 bytes in base64.
    encryption = "ZGV2IGluc3RhbmNlLCBkZWxldGlvbiBsaXN0IGtleSE=";
  };
  grant = bucket: key: ''
    $GARAGE key info ${key.id} >/dev/null 2>&1 \
      || $GARAGE key import --yes -n ${bucket}-dev ${key.id} ${key.secret}
    $GARAGE bucket allow --read --write --owner ${bucket} --key ${key.id}
  '';
in
{
  packages = builtins.attrValues toolchain;

  enterShell = ''
    export PATH="$DEVENV_ROOT/node_modules/.bin:$PATH"
  '';

  # Listens on a socket in this worktree's runtime directory only.
  services.postgres = {
    enable = true;
    package = toolchain.postgresql;
    initialDatabases = [ { name = "studienbuch"; } ];
  };

  services.garage = {
    enable = true;
    package = toolchain.garage;
    s3Address = "127.0.0.1:${toString (block + 3)}";
    adminAddress = "127.0.0.1:${toString (block + 4)}";
    buckets = [
      bucket
      deletionsBucket
    ];
    afterStart = grant bucket key + grant deletionsBucket deletionsKey;
  };
  processes.garage.ports.rpc.allocate = lib.mkForce (block + 5);
  processes.garage.exec = lib.mkForce ''
    mkdir -p "$DEVENV_STATE/garage/meta" "$DEVENV_STATE/garage/data"
    exec ${config.services.garage.package}/bin/garage -c ${garageConfig} server
  '';

  env = import ./nix/shell-env.nix { inherit pkgs; } // {
    STUDIENBUCH_ENVIRONMENT = "development";
    PUBLIC_URL = "http://localhost:${port "server"}";
    PASSKEY_RP_ID = "localhost";
    DATABASE_URL = "postgresql:///studienbuch?host=${config.env.DEVENV_RUNTIME}/postgres";
    AUTH_SECRET_FILE = "${state}/auth-secret";
    DEMO_KEY_SEED_FILE = "${state}/demo-key-seed";
    S3_ENDPOINT = config.env.GARAGE_S3_ENDPOINT;
    S3_REGION = config.services.garage.region;
    S3_BUCKET = bucket;
    S3_PREFIX = "";
    S3_ACCESS_KEY_ID = key.id;
    S3_SECRET_ACCESS_KEY = key.secret;
    DELETIONS_S3_ENDPOINT = config.env.GARAGE_S3_ENDPOINT;
    DELETIONS_S3_REGION = config.services.garage.region;
    DELETIONS_S3_BUCKET = deletionsBucket;
    DELETIONS_S3_ACCESS_KEY_ID = deletionsKey.id;
    DELETIONS_S3_SECRET_ACCESS_KEY = deletionsKey.secret;
    DELETIONS_ENCRYPTION_KEY = deletionsKey.encryption;
    PHOTO_ACCOUNTS = "*";
    MAIL_URL = "capture:";
    MAIL_FROM = "Studienbuch <studienbuch@localhost>";
    STUDIENBUCH_DEMO_SCHOOL = "seed";
    # `expo start` and `expo run` would otherwise ask for the `typescript` package, which tsrs
    # replaces (ADR 0032), and rewrite apps/app/tsconfig.json.
    EXPO_NO_TYPESCRIPT_SETUP = "1";
    # Up to eight agents share a host, and Vitest would start a worker for every core but one (23 on
    # dev-hauke). Vitest reads this itself. CI's shell (flake.nix) leaves it unset and keeps its width.
    VITEST_MAX_WORKERS = "4";
    # check:changed runs each typecheck under flock(1) on this file, so worktrees on one host take
    # turns. T3's sandboxed workspaces share /nix but not /tmp or the runtime directory. toFile's
    # path depends on name and content only, so worktrees on different nixpkgs share it too.
    STUDIENBUCH_TYPECHECK_LOCK = builtins.toFile "studienbuch-typecheck.lock" "";
  };

  tasks."studienbuch:dependencies" = {
    before = [ "devenv:enterShell" ];
    # Bun keeps a pnpm install's node_modules/.pnpm layout and symlinks, so a checkout that pnpm installed starts over.
    exec = ''
      if [ -d node_modules/.pnpm ]; then rm -rf node_modules apps/*/node_modules packages/*/node_modules; fi
      bun install --frozen-lockfile
    '';
    # Bun writes no install marker, so a bin it links stands in: deleting node_modules invalidates setup.
    execIfModified = [
      "package.json"
      "bun.lock"
      "bunfig.toml"
      "patches/*.patch"
      "apps/*/package.json"
      "packages/*/package.json"
      "node_modules/.bin/vp"
    ];
  };

  tasks."studienbuch:auth-secret" = {
    exec = ''umask 077 && head -c 32 /dev/urandom | base64 > "$AUTH_SECRET_FILE"'';
    status = ''test -s "$AUTH_SECRET_FILE"'';
    before = [ "devenv:processes:server" ];
  };

  # The demo accounts' root keys derive from it, so it stays as long as the instance's database.
  tasks."studienbuch:demo-key-seed" = {
    exec = ''umask 077 && head -c 32 /dev/urandom | base64 > "$DEMO_KEY_SEED_FILE"'';
    status = ''test -s "$DEMO_KEY_SEED_FILE"'';
    before = [
      "studienbuch:prepare"
      "devenv:processes:server"
    ];
  };

  tasks."studienbuch:prepare" = {
    exec = "bun ${root}/apps/server/src/main.ts prepare";
    # Garage, because after a restore `prepare` reads the list of deletions.
    after = [
      "devenv:processes:postgres"
      "devenv:processes:garage"
    ];
    before = [ "devenv:processes:server" ];
  };

  processes.server = {
    ports.http.allocate = block;
    cwd = "${root}/apps/server";
    # Restarts when a file the server imports changes.
    exec = "exec bun --watch src/main.ts serve";
    env = {
      HOST = "127.0.0.1";
      PORT = port "server";
      STUDIENBUCH_DEV_WORKTREE = worktree;
      STUDIENBUCH_DEV_WEB_URL = origin "web";
      STUDIENBUCH_DEV_APP_URL = origin "app";
    };
    after = [ "devenv:processes:garage" ];
    ready.http.get = {
      port = config.processes.server.ports.http.value;
      path = "/api/health/ready";
    };
  };

  processes.web = {
    ports.http.allocate = block + 1;
    cwd = "${root}/apps/web";
    exec = "exec node_modules/.bin/vp dev --host 127.0.0.1 --port ${port "web"} --strictPort";
  };

  # Metro holds about 1 GB from its start, half of a dev instance, and up to eight agents share a
  # host. So it starts only on request, `devenv processes start app && devenv processes wait`, and
  # until then the server answers `/app` with that command (DevServers.ts).
  processes.app = {
    start.enable = false;
    ports.http.allocate = block + 2;
    cwd = "${root}/apps/app";
    exec = "exec node_modules/.bin/expo start --port ${port "app"}";
    # So `devenv processes wait` returns once Metro answers.
    ready.http.get = {
      port = config.processes.app.ports.http.value;
      path = "/status";
    };
    env = {
      EXPO_NO_TELEMETRY = "1";
      EXPO_OFFLINE = "1";
    };
  };

  scripts.studienbuch-console = {
    description = "The operator CLI against this worktree's database";
    exec = ''exec bun "$DEVENV_ROOT/apps/server/src/main.ts" console "$@"'';
  };

  scripts.dev-url = {
    description = "This worktree's server URL, once the server there says it serves this worktree";
    exec = ''
      # A shell keeps the worktree it was entered in, so after a cd it would vouch for that one.
      case "$PWD/" in
        "$DEVENV_ROOT"/*) ;;
        *)
          echo "dev-url: this shell belongs to ${worktree}, not to $PWD. Enter this worktree's shell." >&2
          exit 1
          ;;
      esac
      cd "$DEVENV_ROOT"
      port=$(devenv processes list 2>/dev/null | ${pkgs.gawk}/bin/awk '$1 == "server" { if (match($0, /http:[0-9]+/)) print substr($0, RSTART + 5, RLENGTH - 5) }')
      if [ -z "$port" ]; then
        echo "dev-url: no dev instance runs in ${worktree}. Start one with devenv up." >&2
        exit 1
      fi
      url="http://localhost:$port"
      if ! headers=$(${pkgs.curl}/bin/curl -sS --max-time 5 -o /dev/null -D - "$url/api/health/live"); then
        echo "dev-url: nothing answers at $url, though devenv runs the server there." >&2
        exit 1
      fi
      served=$(printf '%s' "$headers" | tr -d '\r' \
        | ${pkgs.gawk}/bin/awk -F': ' 'tolower($1) == "x-studienbuch-worktree" { print $2 }')
      if [ "$served" != "${worktree}" ]; then
        echo "dev-url: $url serves ''${served:-no worktree}, not ${worktree}. Don't use it." >&2
        exit 1
      fi
      echo "$url"
    '';
  };
}
