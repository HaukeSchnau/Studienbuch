import { useIsFocused } from "expo-router";
import { StatusBar, type StatusBarStyle } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Sets the status bar's style for what the caller draws under it. Only the view that holds the top
 * inset sits under the status bar, so a screen below a `Banner` leaves the style to the banner.
 * The last `StatusBar` mounted wins, so hidden screens, such as the tabs under a pushed screen,
 * render none, and a screen that comes back mounts its own again.
 */
export function TopStatusBar({ style }: { readonly style: StatusBarStyle }) {
  const focused = useIsFocused();
  const { top } = useSafeAreaInsets();

  return focused && top > 0 ? <StatusBar style={style} /> : null;
}
