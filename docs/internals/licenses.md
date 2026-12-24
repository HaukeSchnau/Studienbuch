# Licences of what the app ships

"Open-Source-Lizenzen" lists every package and library the builds ship, with its licence text and any NOTICE. `vp run licenses` in `apps/app` writes the list (`Licenses.json`) and the texts (`LicenseTexts.json`). It needs network, because it fetches the native libraries' texts.

The npm packages come from the builds themselves: the three platforms' source maps, the natively linked modules and the files `app.config.ts` embeds. The libraries compiled into the builds, such as SQLCipher, OpenSSL or what React Native, Fresco and Play services carry, are in `apps/app/licenses/native.json`. Each entry names its platforms, how it was found (`from`) and where each text comes from: an `https` URL pinned to the release, or a file under `apps/app`.

## When to look again

`native.json`'s `reviewed` lists the packages with native code or wasm whose compiled-in libraries the entries account for. A package that links natively but isn't listed fails `licenses/NativeLicenses.test.ts` in CI, and both the generator and `build:web` (`licenses/check-wasm.mts`) refuse a wasm file from an unlisted package, or one of our own whose path isn't listed. Both catch a new package, not a new version. The same test fails when `Licenses.json` misses an entry of `native.json`, so the list gets written again after each edit.

Look again after a bump of Expo's SDK, React Native, `react-native-quick-crypto`, `expo-sqlite`, `expo-updates`, `react-native-passkeys` or `@journeyapps/wa-sqlite` (with `nix/sqlite-wasm.nix`), and when adding a package to `reviewed`. Compare what the steps below find with the entries, and update versions and texts.

## How to find them

- **iOS.** `expo prebuild --platform ios --no-install` and `pod install` on m1, as `apps/app/build-ios-simulator.sh` does without the build. `ios/Podfile.lock` lists every pod. Pods from a path in `node_modules` are npm packages the list already has. The rest are libraries: `hermes-engine`, React Native's dependencies (`boost`, `RCT-Folly`, `fmt`, `glog`, `DoubleConversion`, `fast_float`, `SocketRocket`) and pods such as `ReachabilitySwift`. CocoaPods' acknowledgements file misses most of them.
- **Android.** `expo prebuild --platform android --no-install`, then `./gradlew :app:dependencies --configuration releaseRuntimeClasspath` with `apps/app/build-android-apk.sh`'s environment and init script. Every Maven artifact not built from `node_modules` belongs to an entry, grouped by project (`androidx.*` is AndroidX). React Native's C++ dependencies take their versions from `react-native/gradle/libs.versions.toml`.
- **Native code inside a package.** Look for `vendor/`, `deps/` and `third-party/` folders in each linked package, and at what its podspec downloads (`react-native-quick-crypto` fetches OpenSSL). The `.so` files in a release APK show what each one carries: `strings` finds version strings such as `OpenSSL 3.3.2` or `libjpeg-turbo version 2.1.5.1`.
- **Play services.** Their AARs carry the notices of what they bundle in `third_party_licenses.json` and `.txt`. `licenses/google-play-services.txt` is every distinct notice of the AARs Gradle resolves, under the names that share it.

  ```python
  # python3 play-notices.py <the resolved play-services-*.aar and googleid-*.aar> > google-play-services.txt
  import json, sys, zipfile
  texts = {}
  for path in sys.argv[1:]:
      with zipfile.ZipFile(path) as aar:
          index = json.loads(aar.read("third_party_licenses.json"))
          body = aar.read("third_party_licenses.txt")
      for name, at in index.items():
          text = body[at["start"] : at["start"] + at["length"]].decode().strip()
          texts.setdefault(text, set()).add(name)
  for text, names in sorted(texts.items(), key=lambda each: sorted(each[1])[0].lower()):
      print(", ".join(sorted(names, key=str.lower)) + ":\n\n" + text + "\n\n")
  ```

  The checked-in file has trailing spaces and repeated blank lines removed (`sed -e 's/[[:space:]]*$//' | cat -s`).

- **Web.** The web export's `assets/__node_modules/…` holds each wasm file under its package, and `assets/__packages/…` under a workspace package. `mc-wa-sqlite.wasm` from `packages/sqlite-wasm` carries what `nix/sqlite-wasm.nix` compiles in: SQLite and SQLite3 Multiple Ciphers (the amalgamation it fetches, with Multiple Ciphers' sources for its ciphers), `extension-functions.c` (checked in as `nix/extension-functions.c`; its header names no licence, but the [repository](https://gitlab.com/liamh/extension-functions) of its maintainer, Liam Healy, has the same file at `f1e8effa` and added the Unlicense in 2017), and Emscripten's runtime with musl, at nixpkgs' version.
