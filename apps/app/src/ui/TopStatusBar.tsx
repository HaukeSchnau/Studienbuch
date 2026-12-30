import { useIsFocused } from "expo-router";
import { StatusBar, type StatusBarStyle } from "expo-status-bar";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetRoom } from "./navigation/SheetRoom.ts";

/**
 * Sets the status bar's style for what the caller draws under it, which a screen below a `Banner` leaves
 * to the banner, also on an iPad, whose floating menu gives it a top inset there. The last `StatusBar`
 * mounted wins, so hidden screens, such as the tabs under a pushed one, render none until they come back.
 */
export function TopStatusBar({ style }: { readonly style: StatusBarStyle }) {
  const focused = useIsFocused();
  const { top } = useSafeAreaInsets();
  const { height: banner } = SheetRoom.useTakenByBanner();

  return focused && top > 0 && banner === 0 ? <StatusBar style={style} /> : null;
}
