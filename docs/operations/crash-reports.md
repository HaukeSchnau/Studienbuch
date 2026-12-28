# Crash reports

The app reports its own JavaScript crashes ([ADR 0053](../adr/0053-crash-reports-hold-no-text-and-name-no-account.md)). Each report is one `Crash.reported` span of beta's or a preview's server, and srv-1 keeps it for 7 days. `service.version` is the revision of the server that took the report.

The crashes of the last day, most frequent first:

```sh
ssh srv-1 'clickhouse client -q "
  select ResourceAttributes['"'service.instance.id'"'] as server,
    SpanAttributes['"'crash.kind'"'] as kind, SpanAttributes['"'crash.tag'"'] as tag,
    SpanAttributes['"'crash.route'"'] as route, SpanAttributes['"'crash.platform'"'] as platform,
    SpanAttributes['"'crash.release.revision'"'] as revision,
    ResourceAttributes['"'service.version'"'] as served,
    sum(toUInt32(SpanAttributes['"'crash.count'"'])) as times,
    SpanAttributes['"'crash.frames'"'] as frames
  from otel.otel_traces
  where SpanName = '"'Crash.reported'"' and Timestamp > now() - interval 1 day
  group by all order by times desc format Vertical"'
```

`crash.hour` is the first hour it happened, in UTC. A phone sends at its next launch or once the network returns, at most once an hour, so a report can be up to 7 days older than its span.

## Find the place in the code

`crash.frames` holds positions, the place of the throw first, and no function names. Rebuild the JavaScript of that revision, which takes a few minutes, and look the position up. The app's module paths and the order of its modules depend on the installed packages, so install them at that revision.

```sh
git clone https://knot.schnau.dev/schnau.dev/studienbuch /tmp/crash && cd /tmp/crash
git checkout <crash.release.revision>
nix develop .#ci && bun install && cd apps/app
export CI=1 EXPO_PUBLIC_API_URL=https://beta.studienbuch.app EXPO_PUBLIC_REVISION=$(git rev-parse HEAD)
symbolicate=$(echo ../../node_modules/.bun/metro-symbolicate@*/node_modules/metro-symbolicate/src/index.js)
```

**A phone, `bundle` with a line above 1**, such as `{"file":"bundle","line":534540,"col":46}`. This is an over-the-air update, on iOS and Android, which most phones run, or the bundle inside an iOS store build. `sign-updates` compiles the updates from this same export, so the line is the line of the plain JavaScript, comments included. Take `ios` or `android` from `crash.platform`:

```sh
bun run expo export --platform ios --no-bytecode --no-minify --source-maps --output-dir /tmp/crash-out
sed -n 534540p /tmp/crash-out/_expo/static/js/ios/index-*.js
node $symbolicate /tmp/crash-out/_expo/static/js/ios/index-*.map 534540 46
```

`sed` prints the code that threw. The last command names its file; the line it gives can be the start of the component, because the React Compiler rewrites components.

**An Android phone, `bundle` with line 1**, such as `{"file":"bundle","line":1,"col":4034602}`. This is the bundle inside an Android store build that has taken no update yet, whose Hermes compiler leaves the lines out. The column is an offset in the bytecode, which the map of a bytecode export resolves to file and line:

```sh
bun run expo export --platform android --source-maps --output-dir /tmp/crash-out
node $symbolicate /tmp/crash-out/_expo/static/js/android/index-*.map 1 4034602
```

**A browser**, whose `file` is the hash in the script's name. Its report has no revision: `served` is the server's, which delivered the script unless the tab or its service worker is older. The export below names its scripts with the same hashes, so a hash that is missing means another revision:

```sh
unset EXPO_PUBLIC_API_URL EXPO_PUBLIC_REVISION
bun run expo export --platform web --source-maps --output-dir /tmp/crash-out
node $symbolicate /tmp/crash-out/_expo/static/js/web/*-<file>.js.map <line> <col>
```

Delete `/tmp/crash` and `/tmp/crash-out` afterwards.
