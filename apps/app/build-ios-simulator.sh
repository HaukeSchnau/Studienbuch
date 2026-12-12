#!/usr/bin/env bash
# Builds the app for the iOS simulator on m1 and prints the .app's path. Run it from a git clone of your pushed
# bookmark in ~/Developer/agents/<task>/ on m1 (fleet's nightly cleanup lists copies left there),
# outside any Nix shell, since it installs the dependencies itself: `apps/app/build-ios-simulator.sh
# [<server URL>]`. The server defaults to beta. Each step's log and Xcode's output go to apps/app/build/.
set -euo pipefail

app=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$app/../.." && pwd)
out=$app/build

# Outside git, the flake would copy the whole tree, node_modules included, into the Nix store.
if ! git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "build-ios-simulator: $root is not a git checkout; clone your pushed bookmark instead" >&2
  exit 1
fi

export EXPO_PUBLIC_API_URL=${1:-https://beta.studienbuch.app}
# CocoaPods requires a UTF-8 locale.
export CI=1 EXPO_NO_TELEMETRY=1 LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8
mkdir -p "$out"

# Runs one step with its output in build/<step>.log, and shows the log's end when it fails.
step() {
  local name=$1 log=$out/$1.log
  shift
  echo "build-ios-simulator: $name"
  if ! "$@" >"$log" 2>&1; then
    tail -n 40 "$log" >&2
    echo "build-ios-simulator: $name failed, the whole log is $log" >&2
    exit 1
  fi
}

# Node and pnpm come from CI's shell. CocoaPods and Xcode run outside it, on m1's own toolchain.
ci() { nix develop "$root#ci" --command "$@"; }

# m1 shares Xcode with CI through builder-control. A Mac without it, such as the MacBook standing in
# for m1, builds directly.
queued() { if command -v builder-control >/dev/null; then builder-control run -- "$@"; else "$@"; fi; }

step install ci pnpm --dir "$root" install --frozen-lockfile
step prebuild ci pnpm --dir "$app" exec expo prebuild --platform ios --no-install
node=$(ci sh -c 'command -v node' 2>/dev/null)
echo "export NODE_BINARY=$node" >"$app/ios/.xcode.env.local"
# The Podfile resolves Expo and React Native from the directory it runs in.
cd "$app/ios"
step pods pod install
# Simulators on Apple silicon run arm64 only, and a Release build would add x86_64. m1 has 8 cores and
# builder-control admits two heavy jobs, so each compiles 4 wide.
step xcodebuild queued xcodebuild build -jobs 4 \
  -workspace "$app/ios/Studienbuch.xcworkspace" -scheme Studienbuch -configuration Release \
  -sdk iphonesimulator -destination "generic/platform=iOS Simulator" ARCHS=arm64 \
  -derivedDataPath "$out/DerivedData"

echo "$out/DerivedData/Build/Products/Release-iphonesimulator/Studienbuch.app"
