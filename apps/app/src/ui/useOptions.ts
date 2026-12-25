import { type ComponentRef, useEffect, useRef } from "react";
import { AccessibilityInfo, type View } from "react-native";

/**
 * Refs for a few options that open under a button, such as the courses of a subject, and for the
 * accessible `heading` above them. A screen reader goes to the heading once they show, `after`
 * milliseconds after they arrive. useOptions.web.ts moves the keyboard's focus to the options, and with
 * the arrow keys from one to the next.
 */
export function useOptions(arrives: boolean, after: number) {
  const heading = useRef<ComponentRef<typeof View>>(null);
  const options = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!arrives) return;

    const timer = setTimeout(() => {
      if (heading.current !== null) {
        AccessibilityInfo.sendAccessibilityEvent(heading.current, "focus");
      }
    }, after);

    return () => clearTimeout(timer);
  }, [arrives, after]);

  return { heading, options };
}
