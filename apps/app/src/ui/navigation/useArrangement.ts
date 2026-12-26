import { Tokens } from "@stu/ui/Tokens";
import { Platform, useWindowDimensions } from "react-native";

export type Arrangement = "bar" | "rail" | "sidebar";

/**
 * Where the tabs stand: in a bar at the bottom, or on a wide web page at its left, as a rail with
 * the names below the icons and, with more room, as a sidebar with the names beside them. The phones'
 * apps have the bar at every width.
 */
export function useArrangement(): Arrangement {
  const { width } = useWindowDimensions();

  if (Platform.OS !== "web" || width < Tokens.layout.wideBreakpoint) return "bar";

  return width < Tokens.layout.sidebarBreakpoint ? "rail" : "sidebar";
}
