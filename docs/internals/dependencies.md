# Dependencies

Why the root `package.json` pins what it pins. Bun reads JSON without comments, so the reasons live
here; change this file with the entry it explains.

## Catalog

- `tsrs`: Exactly the tsrs that Vite+ bundles, so the lint's type check and `tsrs -p` are one
  compiler.
- `vite`, `vite-plus`, `vitest`: Vite+ bundles Vite and Vitest. These two follow its release, so
  every package and plugin resolves the same copies as `vp`.
- `effect`, `@effect/platform-node`, `@effect/sql-pg`, `@effect/vitest`, `@effect/atom-react`,
  `@effect/sql-pglite`, `@effect/sql-sqlite-node`, `@effect/sql-sqlite-wasm`: Effect's unstable
  modules change in patch releases, so `effect` and every `@effect/*` sit at one exact version and
  move together.
- `@effect/wa-sqlite`: The wasm SQLite build behind @effect/sql-sqlite-wasm, which bundles SQLite
  3.50.4. The app's worker uses @journeyapps/wa-sqlite; the app lists this one as the page-side
  driver's peer.
- `@journeyapps/wa-sqlite`: PowerSync's wa-sqlite fork, whose `mc-` build adds SQLite3 Multiple
  Ciphers, so the web app's database is encrypted at rest. It bundles SQLite 3.53.0 and PowerSync's
  unused core extension.
- `drizzle-kit`, `drizzle-orm`: Drizzle's Effect driver exists only in the 1.0 release candidates.
  Its pin moves together with Effect's (ADR 0012).
- `oxc-transform-react`: The React Compiler on Oxc for the web build. Its 0.x version follows
  @vitejs/plugin-react's peer range (`^0.152.0` in 6.1.2), so it moves when the plugin does.
- `react`, `react-dom`, `react-native`, `react-native-web`: React, React Native and React Native Web
  follow Expo SDK 58's pins, so the landing page renders with the versions the app runs.
- `expo`, `expo-constants`, `expo-font`, `expo-linking`, `expo-local-authentication`, `expo-router`,
  `expo-secure-store`, `expo-splash-screen`, `expo-sqlite`, `expo-status-bar`, `expo-symbols`,
  `expo-system-ui`, `expo-updates`, `@expo/metro-runtime`, `react-native-safe-area-context`,
  `react-native-screens`, `react-native-svg`: The Expo app. Expo 58.1.2 pins React Native 0.88.2
  above, the first pair whose StatusBar works on iOS 27. Every Expo module in this entry sits at the
  version Expo 58.1.2 names in `bundledNativeModules.json`, so the native SDK moves as one.
- `@expo-google-fonts/nunito`: Nunito as static TTFs, which native builds embed. The web keeps the
  variable font from @stu/ui.
- `react-native-quick-crypto`, `react-native-nitro-modules`, `react-native-quick-base64`: The native
  crypto pair WP-2 proved on Hermes; quick-crypto was built against these two.
- `@noble/post-quantum`: X-Wing for key boxes (D38).
- `@noble/hashes`: SHA-256 for the sync contract's hash, synchronous on Hermes, browsers and Node.
- `temporal-polyfill`: Civil dates through its functional API, which defers to a native Temporal
  where one exists and runs on Hermes, which has none (ADR 0001).
- `better-auth`, `@better-auth/passkey`: Accounts. Better Auth and its passkey plugin move together,
  and the passkey patch below names the exact release (ADR 0028).
- `pg`, `@types/pg`: Better Auth's own pool, beside Effect's client (stack.md). Pure JS: the bundle
  never loads the optional pg-native addon.
- `nodemailer`: SMTP for `MAIL_URL`. It ships its own types.
- `expo-network`: The network state that the engine's connection supervisor follows on iOS and
  Android, at the version Expo 58.1.2 names in `bundledNativeModules.json`.
- `@vitest/browser-playwright`, `playwright`: Browser tests (`*.browser.test.ts`): Vitest's
  Playwright provider at Vite+'s Vitest version, and the Playwright whose browsers nixpkgs builds
  (`playwright-driver.browsers`).
- `@expo/metro-config`: Metro's Babel transformer, which apps/app/metro.transformer.js wraps, at the
  version Expo 58.1.2 depends on.
- `better-call`: Signs a demo session's token the way Better Auth's bearer plugin does, at Better
  Auth's own version of it.
- `@noble/curves`: Ed25519 public keys from a seed without exporting the private key. The version
  @noble/post-quantum pins.
- `@simplewebauthn/browser`, `react-native-passkeys`: Passkeys in the app: the browser's WebAuthn
  through SimpleWebAuthn, and iOS and Android through react-native-passkeys, the one library that
  maps PRF on iOS (stack.md).
- `@noble/ciphers`: AES-256-GCM for NobleCrypto, the synchronous suite in @stu/e2ee/testing. The
  version Better Auth and @noble/post-quantum already install.
- `react-native-reanimated`, `react-native-worklets`: Motion on iOS, Android and the web (stack.md),
  at the versions Expo 58.1.2 names in `bundledNativeModules.json`. babel-preset-expo adds the
  worklets plugin once it resolves.
- `@better-auth/core`: Better Auth's placeholder address and its transactions for our own sign-in
  routes, at the version Better Auth itself depends on, so both share one instance.
- `@schnau/webuntis-api`: WebUntis, read-only, behind the import's seam (m2-import-corpus.md). The
  harness decodes recorded bodies with its schemas, so the import sees what the live client would
  return.
- `age-encryption`: age encryption for the import corpus's archives (m2-import-corpus.md, section
  5), so packing and fetching need no age binary on the dev hosts or in CI.
- `fflate`: The archive a leaving school gets back (`SchoolExport`): plain ZIP, no encryption on the
  server.

## Overrides

- `@electric-sql/pglite@*`: @effect/sql-pglite would otherwise bring its own older PGlite.
- `react-native-worklets@*`, `react-native-gesture-handler@*`: A native module links once, so Expo's
  own optional peer gets the app's version too.
- `react-native-gesture-handler@*` names its version here, outside the catalog, because no package
  depends on it: it links natively through expo-router's drawer (react-native-drawer-layout's
  peer), at the version Expo 58.1.2 names in `bundledNativeModules.json`.

## Patches

- `@better-auth/passkey@1.7.14`: Passkey sign-in asks for "preferred" user verification and both
  verify calls accept none, but the PRF unlock needs verification on every assertion (recovery.md,
  section 4). The patch reads `authenticatorSelection.userVerification` for all three, so "required"
  applies everywhere. It also takes the registration's `name` for the display name, which would
  otherwise be an account's placeholder address (`WithoutAddress`). `Auth.test.ts` fails when a bump
  drops either. Delete the first part once upstream PR #11155 or #11981 ships, the second once
  upstream uses `name` for both.
- `@effect/sql-sqlite-wasm@4.0.7`: A web worker that fails before it says "ready" (its script can't
  load offline without the service worker's copy) makes the client restart through a variable it
  hasn't assigned yet: an uncaught ReferenceError, and the database never opens. The patch fails
  that open instead. `database.browser.test.ts` hangs without it. Upstream 4.2.1 still has the bug;
  delete the patch once a release fails the open itself.
- `expo-local-authentication@58.0.3`: Android's BiometricPrompt silently refuses to start in an
  activity that saved its state, and the system fails it while the window isn't in front yet: after
  an over-the-air restart in the background the app lock asked at once, and "Entsperren" stayed busy
  until a force-quit (ADR 0044). The patch waits until the activity is resumed and its window has
  focus. Expo links a prebuilt Android library unless `expo.autolinking.android.buildFromSource` in
  apps/app's package.json names the package, which it does for this patch. Delete both once upstream
  asks only in front.
- `expo-router@58.0.35`: Expo Router ignores `experiments.baseUrl` while NODE_ENV is development
  (expo/expo#47701), so behind the dev server's front door `/app/...` matched no route and links
  left `/app`. The patch is upstream's fix, expo/expo#49236: apply the base URL in every mode, as
  release builds do. Bumping expo-router leaves this key unused; then delete the patch if the new
  release contains #49236, or recreate it with `bun patch` if not.
- `react-native-screens@4.31.0`: Apps built with the iOS 27 SDK can't set the status bar app-wide,
  so React Native's StatusBar keeps its style on the root view controller (RCTStatusBarAppearance).
  UIKit asks the top native screen instead, which answered "auto": dark icons on the green header.
  The patch answers with React Native's style when no screen sets its own `statusBarStyle`.
  StatusBar's `hidden` still does nothing under a screen; no code sets it. Delete the patch once
  react-native-screens does the same.

## What Bun doesn't check

- pnpm's `catalogMode: strict` refused a dependency added with a version instead of `catalog:`. Bun
  has no such setting, so review keeps every shared package on the catalog.
- pnpm's `peerDependencyRules` allowed `@effect/wa-sqlite` 0.2.1 under `@effect/sql-sqlite-wasm`,
  whose range is stale: Effect's own repository tests it against 0.2.1. Bun installs it without a
  rule.

## Release age

`bunfig.toml` installs a release once it is a day old. `minimumReleaseAgeExcludes` names the
exceptions: our own packages (`@schnau/tsconfig`, `@schnau/oxlint`), so their releases are usable
the day they come out, and same-day releases we needed then. Delete each of those at the next bump
of its package.

## deploy/

The Alchemy stack in `deploy/` installs on its own (`deploy/bun.lock`), outside the root workspace,
so the deploy step installs only Alchemy and the providers, and an Alchemy bump never rebuilds the
release bundle. Its `trustedDependencies` is empty: workerd's install script serves only
`alchemy dev`, Cloudflare's local runtime.
