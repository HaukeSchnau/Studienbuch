import { AccessibilityInfo } from "react-native";

// focus.web.ts is the web's half, so this one runs only on the phones.
export const focus = (node: number) => AccessibilityInfo.sendAccessibilityEvent(node, "focus");
