import { Frame } from "@stu/ui/Frame";
import type { ReactNode } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useWindowHeight } from "../useWindowHeight.ts";

/**
 * Gives the tabs' pages the frame they stand in: the window less what lies `beside` them, such as the
 * web's rail, and less the sides the system keeps, as iPhone Duo's rail.
 */
export function PageFrame({
  beside = 0,
  children,
}: {
  readonly beside?: number;
  readonly children: ReactNode;
}) {
  const { width } = useWindowDimensions();
  // Typing must not turn one page into two.
  const height = useWindowHeight();
  const { left, right } = useSafeAreaInsets();

  return (
    <Frame.Provider value={{ width: width - beside - left - right, height }}>
      {children}
    </Frame.Provider>
  );
}
