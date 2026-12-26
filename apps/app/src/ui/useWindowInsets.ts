import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

import { useClearTop } from "./useClearTop.ts";

/**
 * What the system's own bars take of the whole window, for what covers it all, such as a lifted photo.
 * The insets inside iOS's tabs count the tab bar as well.
 */
export function useWindowInsets() {
  const { bottom } = useSafeAreaInsets();

  return { top: useClearTop(), bottom: initialWindowMetrics?.insets.bottom ?? bottom };
}
