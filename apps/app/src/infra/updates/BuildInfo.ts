import * as Option from "effect/Option";
import Constants from "expo-constants";
import * as Updates from "expo-updates";
import { Platform } from "react-native";

// Which JavaScript this app runs. Store builds get EXPO_PUBLIC_REVISION from Calder's commit
// (metro.config.js). The web export stays without one, because one bundle serves every deployment
// and its server reports the revision (ADR 0005).

export * as BuildInfo from "./BuildInfo.ts";

/**
 * Whether the server delivered this JavaScript, as it does to a browser. The server's revision is
 * then the app's.
 */
export const servedByServer = Platform.OS === "web";

/** The git revision this JavaScript was built from. None in a build from a working copy. */
export const revision: Option.Option<string> = servedByServer
  ? Option.none()
  : Option.fromNullishOr(process.env.EXPO_PUBLIC_REVISION).pipe(
      Option.filter((value) => value !== ""),
    );

/** The App Store record .calder/ci.ts uploads this build to: beta's, unless production names its own. */
export const appStoreId = process.env.EXPO_PUBLIC_APP_STORE_ID ?? "6751515035";

const config = Constants.expoConfig;

/** The version people see in the stores, from package.json (app.config.ts). */
export const version: string = config?.version ?? "unbekannt";

/** The store build's number, which Calder stamps into each one. None in the browser. */
export const build: Option.Option<string> = servedByServer
  ? Option.none()
  : Option.fromNullishOr(
      Platform.OS === "ios" ? config?.ios?.buildNumber : config?.android?.versionCode?.toString(),
    );

/** "2.0.0 (12)" on the phones, "2.0.0" in the browser. */
export const label: string = Option.match(build, {
  onNone: () => version,
  onSome: (number) => `${version} (${number})`,
});

const major = (version: string | number) => String(version).split(".")[0] ?? "";

/** The system the app runs on, such as "iOS 18.2" or "Android (API 35)", for a support mail. */
export const system: string =
  Platform.OS === "ios"
    ? `iOS ${Platform.Version}`
    : Platform.OS === "android"
      ? `Android (API ${String(Platform.Version)})`
      : "Browser";

/** The system without its minor version, such as "ios 18" or "android 15", and "web" in a browser. */
export const platform: string =
  Platform.OS === "ios"
    ? `ios ${major(Platform.Version)}`
    : Platform.OS === "android"
      ? `android ${major(Platform.constants.Release)}`
      : "web";

export interface Update {
  readonly id: string;
  /** The update that shipped inside the binary, not one an update server delivered. */
  readonly embedded: boolean;
  readonly runtimeVersion: Option.Option<string>;
  readonly channel: Option.Option<string>;
}

/** The running update. None wherever expo-updates is off: on the web, in development and in builds
 * without a server (app.config.ts). */
export const update: Option.Option<Update> = Option.map(
  Option.fromNullishOr(Updates.isEnabled ? Updates.updateId : null),
  (id) => ({
    id,
    embedded: Updates.isEmbeddedLaunch,
    runtimeVersion: Option.fromNullishOr(Updates.runtimeVersion),
    // A build without a channel reports "", not null.
    channel: Option.fromNullishOr(Updates.channel).pipe(Option.filter((channel) => channel !== "")),
  }),
);
