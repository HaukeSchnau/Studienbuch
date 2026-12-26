import { useEffect, useRef, type ComponentRef } from "react";
import { AccessibilityInfo, type View } from "react-native";

/**
 * A ref for the view that takes the screen reader's focus when it mounts, such as a new step's
 * title: VoiceOver and TalkBack move there and read it (useFocusOnMount.web.ts on the web). It takes it
 * again once `settled` turns true, for a view that is made anew when it is measured and finds its place.
 */
export function useFocusOnMount(settled = true) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const before = useRef<boolean>(undefined);

  useEffect(() => {
    if (before.current === settled) return;

    before.current = settled;

    if (ref.current !== null) AccessibilityInfo.sendAccessibilityEvent(ref.current, "focus");
  }, [settled]);

  return ref;
}
