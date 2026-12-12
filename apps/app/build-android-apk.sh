#!/usr/bin/env bash
# Builds a release APK for Android emulators and devices and prints its path. Run it from a git
# checkout on a host with the Android SDK and a JDK (ANDROID_HOME, JAVA_HOME), such as the tower or m1:
#
#   apps/app/build-android-apk.sh [--arch arm64-v8a|x86_64] [<server URL>]
#   apps/app/build-android-apk.sh --swap-js <base.apk> [<server URL>]
#
# The server defaults to beta. Without --arch, the APK holds both ABIs the device pool runs. The APK is
# signed with the debug key `expo prebuild` generates, never the Play upload key. --swap-js puts a
# fresh JavaScript bundle into an APK this script built, which takes a minute instead of a native
# build; images and native code stay those of the base APK, and stamp-embedded-update.sh keeps the
# server's updates from replacing the bundle. Each step's log goes to apps/app/build/.
set -euo pipefail

app=$(cd "$(dirname "$0")" && pwd)
root=$(cd "$app/../.." && pwd)
out=$app/build

usage() {
  sed -n '5,6p' "$0" | sed 's/^#  *//' >&2
  exit 2
}

arch=arm64-v8a,x86_64
base=
while [ $# -gt 0 ]; do
  case $1 in
  --arch) [ $# -ge 2 ] || usage; arch=$2 && shift 2 ;;
  --swap-js) [ $# -ge 2 ] || usage; base=$(realpath "$2") && shift 2 ;;
  -*) usage ;;
  *) break ;;
  esac
done
[ $# -le 1 ] || usage

# Outside git, the flake would copy the whole tree, node_modules included, into the Nix store.
if ! git -C "$root" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  echo "build-android-apk: $root is not a git checkout; clone your pushed bookmark instead" >&2
  exit 1
fi
: "${ANDROID_HOME:?build-android-apk: set ANDROID_HOME to an Android SDK}"

export EXPO_PUBLIC_API_URL=${1:-https://beta.studienbuch.app}
export CI=1 EXPO_NO_TELEMETRY=1
# Gradle keeps its caches here instead of ~/.gradle, so this build never shares a daemon with another
# build on the host. The cache persists between runs of one checkout.
export GRADLE_USER_HOME=$out/gradle
mkdir -p "$out"

# Runs one step with its output in build/<step>.log, and shows the log's end when it fails.
step() {
  local name=$1 log=$out/$1.log
  shift
  echo "build-android-apk: $name" >&2
  if ! "$@" >"$log" 2>&1; then
    tail -n 40 "$log" >&2
    echo "build-android-apk: $name failed, the whole log is $log" >&2
    exit 1
  fi
}

# Node and pnpm come from CI's shell, the SDK and the JDK from the host.
ci() { nix develop "$root#ci" --command "$@"; }

step install ci pnpm --dir "$root" install --frozen-lockfile
# Prebuild recreates android/, and with it the debug keystore that --swap-js signs with.
keystore=$app/android/app/debug.keystore
if [ -z "$base" ] || [ ! -d "$app/android" ]; then
  step prebuild ci pnpm --dir "$app" exec expo prebuild --platform android --no-install
fi

if [ -n "$base" ]; then
  apk=$out/$(basename "$base" .apk)-swapped.apk
  tools=$(printf '%s\n' "$ANDROID_HOME"/build-tools/* | sort -V | tail -n 1)
  rm -rf "$out/embed" && mkdir -p "$out/embed/assets"
  step bundle ci pnpm --dir "$app" exec expo export:embed --platform android --dev false \
    --bytecode --bundle-output "$out/embed/assets/index.android.bundle"
  python3 -c 'import sys, zipfile; sys.stdout.buffer.write(zipfile.ZipFile(sys.argv[1]).read("assets/app.manifest"))' \
    "$base" >"$out/embed/assets/app.manifest"
  step stamp "$app/stamp-embedded-update.sh" "$out/embed/assets/app.manifest"
  # Rewrites the APK with the bundle and the manifest replaced, keeping every other entry and its
  # compression.
  replace() {
    python3 - "$base" "$out/embed/unaligned.apk" "$out/embed" <<'PY'
import os, sys, zipfile
base, target, embed = sys.argv[1:]
with zipfile.ZipFile(base) as src, zipfile.ZipFile(target, "w") as dst:
    for info in src.infolist():
        path = os.path.join(embed, info.filename)
        dst.writestr(info, open(path, "rb").read() if os.path.isfile(path) else src.read(info))
PY
  }
  step replace replace
  # Hermes maps the bundle in place and Android maps native libraries in place, so stored entries
  # need 4-byte alignment and libraries 16 KiB pages; apksigner must keep what zipalign laid out.
  step align "$tools/zipalign" -f -P 16 4 "$out/embed/unaligned.apk" "$out/embed/aligned.apk"
  step sign "$tools/apksigner" sign --ks "$keystore" --ks-pass pass:android \
    --alignment-preserved true --out "$apk" "$out/embed/aligned.apk"
  echo "$apk"
  exit 0
fi

# A host's SDK holds only React Native's NDK and build tools, and may be read-only, as Nix's is.
# Modules that don't pin them would ask Gradle to install the plugin's defaults (Calder's
# Expo.playInternal does the same).
cat >"$out/sdk.gradle" <<'GRADLE'
allprojects {
  ['com.android.library', 'com.android.application'].each { id ->
    plugins.withId(id) {
      android.ndkVersion = rootProject.ext.ndkVersion
      android.buildToolsVersion = rootProject.ext.buildToolsVersion
    }
  }
}
GRADLE
cd "$app/android"
# No daemon, Gradle's or Kotlin's, outlives the build on a shared host. Compiling Kotlin inside
# Gradle's JVM needs more metaspace than the template's 512 MB.
step gradle ci ./gradlew --no-daemon --console=plain --init-script "$out/sdk.gradle" \
  -Dorg.gradle.jvmargs="-Xmx4g -XX:MaxMetaspaceSize=1g" \
  -Pkotlin.compiler.execution.strategy=in-process -PreactNativeArchitectures="$arch" \
  :app:assembleRelease
apk=$out/studienbuch-${arch/,/-}.apk
cp app/build/outputs/apk/release/app-release.apk "$apk"
echo "$apk"
