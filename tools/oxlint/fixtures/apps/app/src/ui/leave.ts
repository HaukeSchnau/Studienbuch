// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: expo-linking's openURL
import { openURL } from "expo-linking";
import * as ExpoLinking from "expo-linking";
import type { openURL as OpenURL } from "expo-linking";
// oxlint-disable-next-line studienbuch/import-boundaries -- fixture: a namespace import reaches Pressable too
import * as ReactNative from "react-native";
import { Linking } from "react-native";

const page = "https://example.org/impressum";

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: react-native's Linking
export const viaLinking = () => Linking.openURL(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: through a namespace import
export const viaNamespace = () => ReactNative.Linking.openURL(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: expo-linking's namespace
export const viaExpo = () => ExpoLinking.openURL(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: the browser's window
export const viaWindow = () => window.open(page, "_blank");

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: the window through globalThis
export const viaGlobalThis = () => globalThis.window.open(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url, typescript/unbound-method -- fixture: destructured from the window
const { open: openWindow } = window;
export const viaDestructured = () => openWindow(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: destructured from Linking
const { openURL: openLink } = Linking;
export const viaLinkingDestructured = () => openLink(page);

// oxlint-disable-next-line studienbuch/no-raw-open-url -- fixture: the global open
export const viaGlobal = () => open(page);

export const imported = openURL;

// A type-only import opens nothing.
export type Opener = typeof OpenURL;

// Deep links in, a local `open` and another object's `open` leave nothing.
export const initial = () => Linking.getInitialURL();
export const local = (open: (url: string) => void) => open(page);
export const dialog = (sheet: { readonly open: () => void }) => sheet.open();
