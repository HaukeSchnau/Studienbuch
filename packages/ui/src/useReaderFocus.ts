import { type ComponentRef, type RefObject, useEffect } from "react";
import { AccessibilityInfo, Platform, type View } from "react-native";

/**
 * Moves VoiceOver or TalkBack to the view once `takes` turns true, such as to the next row when the
 * one it stood on has left. Otherwise it would start at the screen's top. Without a screen reader
 * nothing happens, nor on the web, where Tab goes on from the place of a row that left.
 */
export function useReaderFocus(ref: RefObject<ComponentRef<typeof View> | null>, takes: boolean) {
  useEffect(() => {
    if (takes && ref.current !== null && Platform.OS !== "web") {
      AccessibilityInfo.sendAccessibilityEvent(ref.current, "focus");
    }
  }, [ref, takes]);
}
