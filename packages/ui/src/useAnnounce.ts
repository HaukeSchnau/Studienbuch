import { useEffect } from "react";
import { AccessibilityInfo, Platform } from "react-native";

/**
 * Reads `text` out on the phones once it is given, and again when it changes, after what the
 * screen reader is saying, so two that come at once are both heard. `undefined` reads nothing. It
 * does nothing on the web, so a box that must be read out uses `Alert`, which adds the alert role.
 */
export function useAnnounce(text: string | undefined) {
  useEffect(() => {
    // react-native-web has no announceForAccessibilityWithOptions, though the types say it has.
    if (text !== undefined && Platform.OS !== "web") {
      AccessibilityInfo.announceForAccessibilityWithOptions(text, { queue: true });
    }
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
