import { HeaderHeightContext } from "expo-router/react-navigation";
import { use } from "react";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { isIPad } from "./is-ipad.ts";

/**
 * The top inset, which in an iPad's window also clears the three dots iPadOS lays over the corner where
 * a title or the way back stands. iOS's own header keeps off the dots by itself, and a `Banner` above
 * has taken the whole top.
 */
export function useClearTop() {
  const { top } = useSafeAreaInsets();
  const { top: clear } = useSafeAreaInsets({ cornerAdaptation: "vertical" });
  const header = use(HeaderHeightContext) ?? 0;
  const dots = isIPad && top > 0 && header === 0;

  return dots ? Math.max(top, clear) : top;
}
