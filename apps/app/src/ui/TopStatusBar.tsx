import { StatusBar, type StatusBarStyle } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

/**
 * Sets the status bar's style for what the caller draws under it. Only the view that holds the top
 * inset sits under the status bar, so a screen below a `Banner` leaves the style to the banner.
 */
export function TopStatusBar({ style }: { readonly style: StatusBarStyle }) {
  return useSafeAreaInsets().top > 0 ? <StatusBar style={style} /> : null;
}
