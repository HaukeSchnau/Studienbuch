import { Platform } from "react-native";

/** Whether this is an iPad, where the app runs in a window of any size and iOS floats its sheets. */
export const isIPad = Platform.OS === "ios" && Platform.isPad;
