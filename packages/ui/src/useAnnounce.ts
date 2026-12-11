import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Reads `text` out on the phones once it shows, and again when it changes. It does nothing on the
 * web, so a box that must be read out uses `Alert`, which calls this and adds the web's alert role.
 */
export function useAnnounce(text: string) {
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
}

/**
 * Reads a status line out on iOS when it shows or changes, after what VoiceOver is saying. Give
 * the line `accessibilityLiveRegion="polite"` for Android and the web; iOS has no live regions.
 */
export function useAnnounceStatus(text: string | undefined) {
  useEffect(() => {
    if (Platform.OS === "ios" && text !== undefined) {
      AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
    }
  }, [text]);
}
