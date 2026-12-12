import { useIsFocused } from "expo-router";
import { useState } from "react";

/**
 * Whether the calling screen has been in front since it mounted. The phones' tab bar builds every
 * tab at start, so a tab gates work it needs only once seen on this, and keeps it from then on, as
 * a tab built on its first visit would.
 */
export function useShownOnce() {
  const focused = useIsFocused();
  const [shown, setShown] = useState(focused);

  if (focused && !shown) setShown(true);

  return shown || focused;
}
