import * as ReactNative from "react-native";
import {
  AccessibilityInfo,
  Alert,
  Dimensions,
  findNodeHandle,
  Linking,
  Platform,
  Platform as NativePlatform,
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a named export react-native-web lacks fails the build
  PermissionsAndroid,
  Vibration,
} from "react-native";

export const missing = (text: string, node: number) => {
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a method react-native-web lacks
  AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: called by a computed string key
  AccessibilityInfo["sendAccessibilityEvent"](node, "focus");
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a Linking method react-native-web lacks
  void Linking.openSettings();
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: an export react-native-web lacks, through the namespace
  void ReactNative.PermissionsAndroid.request("android.permission.CAMERA");

  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a missing method, destructured
  const { announceForAccessibilityWithOptions, isReduceMotionEnabled } = AccessibilityInfo;

  return [announceForAccessibilityWithOptions, isReduceMotionEnabled, PermissionsAndroid];
};

// oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a property react-native-web lacks
export const tv = Platform.isTV;

export const empty = (text: string, buttons: ReadonlyArray<object>) => {
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: an alert that never shows
  Alert.alert(text, undefined, [...buttons]);
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: an announcement nobody hears
  AccessibilityInfo.announceForAccessibility(text);
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: through a namespace import
  ReactNative.Alert.alert(text);
};

export const throws = (view: number) => {
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a function react-native-web throws on
  findNodeHandle(view);
  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a method react-native-web throws on
  Dimensions.set({});
};

// What react-native-web implements passes.
export const implemented = () => {
  Vibration.vibrate(100);
  void Linking.openURL("https://example.org");
  void AccessibilityInfo.isReduceMotionEnabled();

  return Platform.OS;
};

// A type position runs nowhere.
export type Announce = typeof AccessibilityInfo.announceForAccessibilityWithOptions;

export const guarded = (text: string) => {
  if (Platform.OS !== "web") AccessibilityInfo.announceForAccessibilityWithOptions(text, {});

  if (Platform.OS === "ios") {
    Alert.alert(text);
  } else if (Platform.OS === "android") {
    ReactNative.ToastAndroid.show(text, 0);
  }

  if (Platform.OS === "web") {
    Vibration.vibrate(10);
  } else {
    void Linking.openSettings();
  }

  const shown = ReactNative.Platform.OS === "web" ? null : Alert.alert(text);

  if (!(NativePlatform.OS === "web")) AccessibilityInfo.announceForAccessibility(text);

  return Platform.OS !== "web" && text !== "" && shown === null && ReactNative.ToastAndroid;
};

export const earlyReturn = (text: string) => {
  if (Platform.OS === "web") return;

  Alert.alert(text);
};

// Everything but iOS returns, the web included.
export const onlyIOS = (text: string) => {
  if (Platform.OS !== "ios") return;

  AccessibilityInfo.announceForAccessibility(text);
};

export const notAGuard = (
  text: string,
  settings: { readonly Platform: { readonly OS: string } },
) => {
  if (Platform.OS === "android" || Platform.OS === "web") {
    // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: one side of the check is the web
    AccessibilityInfo.announceForAccessibility(text);
  }

  if (settings.Platform.OS !== "web") {
    // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: a Platform that isn't React Native's
    AccessibilityInfo.announceForAccessibility(text);
  }

  if (Platform.OS === "ios") return;

  // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: the return leaves iOS, not the web
  AccessibilityInfo.announceForAccessibility(text);
};

export const hoisted = (text: string) => {
  if (Platform.OS === "web") {
    announce();

    return;
  }

  function announce() {
    // oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: the web's branch calls this before it returns
    AccessibilityInfo.announceForAccessibility(text);
  }
};
