// oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: react-native-web has no default export
import ReactNative from "react-native";

// oxlint-disable-next-line studienbuch/no-react-native-api-missing-on-web -- fixture: re-exporting a missing export fails the build too
export { PermissionsAndroid, Platform } from "react-native";

export const os = ReactNative.Platform.OS;
