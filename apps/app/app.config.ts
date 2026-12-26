import type { ConfigContext, ExpoConfig } from "expo/config";

import { withBackupExclusion } from "./modules/device-files/plugin.ts";
import { withRecoveryCode } from "./modules/recovery-code/plugin.ts";
import { withPasskeys } from "./src/infra/passkeys/plugin.ts";

// The EAS project of `dev.schnau.studienbuch` on Hauke's Expo account, carried over from the old tree.
const projectId = "76a4b2c7-e6dc-40fa-808e-27c1b574d342";

const identity = "dev.schnau.studienbuch";

// The store builds (`@calder-ci/std/Expo` in .calder/ci.ts) stamp a build number into each one. The
// version comes from package.json. The native fingerprint leaves out both (fingerprint.config.js).
const { IOS_BUILD_NUMBER, ANDROID_VERSION_CODE } = process.env;

// A native build's server (AGENTS.md, "Baking in an origin"), which its JavaScript updates come
// from too, signed by main's CI (ADR 0041). The web export has none.
const server = process.env.EXPO_PUBLIC_API_URL;

// The server host whose passkeys and saved passwords a store build may use. Its App ID needs the
// Associated Domains capability, so only the store builds set it (.calder/ci.ts).
const associatedDomain = process.env.STUDIENBUCH_ASSOCIATED_DOMAIN;

// On iOS production ships as the next version of the old app, "IGS Lilienthal", until a later release
// moves it to `identity` (D146). That app then finds the account in the keychain group both share, so
// every production build needs the groups. Their names can't change once a phone has such a build. The
// app's own group comes first: iOS writes entries that name no group to the first one listed.
const productionIdentity = "de.haukeschnau.classMate";

const ios =
  process.env.STUDIENBUCH_CHANNEL === "production"
    ? {
        bundleIdentifier: productionIdentity,
        // The old app runs on iPads, and Apple refuses an update that drops a kind of device.
        supportsTablet: true,
        entitlements: {
          "keychain-access-groups": [
            `$(AppIdentifierPrefix)${productionIdentity}`,
            `$(AppIdentifierPrefix)${identity}.shared`,
          ],
          "com.apple.security.application-groups": [`group.${identity}`],
        },
      }
    : { bundleIdentifier: identity };

const nunito = (weight: number, name: string) => ({
  weight,
  path: `./node_modules/@expo-google-fonts/nunito/${weight}${name}/Nunito_${weight}${name}.ttf`,
});

// The weights the type tokens use (packages/ui, Tokens.type).
const nunitoFaces = [
  nunito(400, "Regular"),
  nunito(500, "Medium"),
  nunito(600, "SemiBold"),
  nunito(700, "Bold"),
  nunito(800, "ExtraBold"),
  nunito(900, "Black"),
];

const app = ({ config }: ConfigContext): ExpoConfig =>
  withPasskeys(
    withBackupExclusion({
      ...config,
      name: "Studienbuch",
      slug: "studienbuch",
      owner: "haukeschnau",
      scheme: "studienbuch",
      orientation: "portrait",
      userInterfaceStyle: "automatic",
      icon: "./assets/icon.png",
      runtimeVersion: { policy: "fingerprint" },
      // Only from the build's own server, never Expo's. A launch starts at once with what the phone
      // has, and a newer update downloads meanwhile and runs from the next launch, so an offline
      // phone never waits. The certificate must match the key main's sign-updates step holds.
      updates:
        server === undefined
          ? { enabled: false }
          : {
              url: new URL("/api/updates/manifest", server).href,
              checkAutomatically: "ON_LOAD",
              fallbackToCacheTimeout: 0,
              codeSigningCertificate: "./updates/certificate.pem",
              codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
              // expo-updates sends an id per installation and the last crash's text, which can
              // hold what the phone decrypted. Both platforms apply these headers last, so they
              // replace the two with a constant.
              requestHeaders: { "EAS-Client-ID": "none", "Expo-Fatal-Error": "none" },
            },
      ios: {
        ...ios,
        // Urbs UG, which owns the App Store account.
        appleTeamId: "2243J9RD68",
        buildNumber: IOS_BUILD_NUMBER ?? "1",
        // Our end-to-end encryption uses only standard algorithms, which Apple counts as exempt. That
        // holds only while the app isn't on the App Store in France, where ANSSI wants a declaration:
        // https://files.schnau.dev/html/studienbuch-roadmap/doc.html?f=design/export-compliance.md
        config: { usesNonExemptEncryption: false },
        // Apps built with the iOS 27 SDK can't set the status bar app-wide, so StatusBar's style
        // reaches iOS only through the view controllers. Expo's template sets this too, but a
        // prebuild into an existing `ios/` keeps the plist it finds.
        infoPlist: { UIViewControllerBasedStatusBarAppearance: true },
      },
      android: {
        package: identity,
        versionCode: Number(ANDROID_VERSION_CODE ?? "1"),
        predictiveBackGestureEnabled: true,
        adaptiveIcon: {
          foregroundImage: "./assets/android-icon-foreground.png",
          backgroundImage: "./assets/android-icon-background.png",
          monochromeImage: "./assets/android-icon-monochrome.png",
        },
      },
      // The page's language is in public/index.html. `lang` here would do the same, but it moves the
      // native fingerprint, and store builds take no update made for another one.
      web: { output: "single", favicon: "./assets/favicon.png" },
      plugins: [
        // `/_sitemap` would list every route, the Sync Lab's too. It stays off on the dev instance
        // as well: the fingerprint hashes this config, so it must not depend on how Expo runs.
        // Every route ships in the web build's entry bundle, so a tab without a service worker
        // (Firefox's private windows, some school browsers) opens any screen once offline.
        ["expo-router", { sitemap: false, asyncRoutes: false }],
        ["expo-sqlite", { useSQLCipher: true }],
        // The backup rules of modules/device-files also leave out the secure store's entries.
        ["expo-secure-store", { configureAndroidBackup: false }],
        [
          "expo-local-authentication",
          {
            faceIDPermission: "Mit Face ID entsperrst du Studienbuch, wenn die App-Sperre an ist.",
          },
        ],
        "react-native-quick-crypto",
        [
          "expo-font",
          {
            ios: { fonts: nunitoFaces.map((face) => face.path) },
            android: { fonts: [{ fontFamily: "Nunito", fontDefinitions: nunitoFaces }] },
          },
        ],
        [
          "expo-splash-screen",
          { backgroundColor: "#6DB868", image: "./assets/icon.png", imageWidth: 200 },
        ],
      ],
      experiments: { typedRoutes: true, reactCompiler: true, baseUrl: "/app" },
      extra: { eas: { projectId } },
    }),
    { associatedDomain },
  );

export default (context: ConfigContext): ExpoConfig =>
  withRecoveryCode(app(context), { associatedDomain });
