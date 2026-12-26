import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * What the system's own bars take of the whole window, for what covers it all, such as a lifted photo.
 * The insets inside iOS's tabs count the tab bar as well.
 */
export function useWindowInsets() {
  const { top, bottom } = useSafeAreaInsets();

  return { top, bottom: initialWindowMetrics?.insets.bottom ?? bottom };
}
