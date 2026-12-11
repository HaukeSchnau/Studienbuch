import { AccessibilityInfo } from "react-native";

// A platform file runs only on the phones.
export const announce = (text: string) => AccessibilityInfo.announceForAccessibility(text);
