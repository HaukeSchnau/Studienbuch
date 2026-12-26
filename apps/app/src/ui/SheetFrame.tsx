import { Frame } from "@stu/ui/Frame";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, useWindowDimensions } from "react-native";

import { useWindowHeight } from "./useWindowHeight.ts";

/** Whether a sheet lies in the window's middle as a dialog, as on a wide web page. */
export const useDialog = () =>
  useWindowDimensions().width >= Tokens.layout.wideBreakpoint && Platform.OS === "web";

export interface SheetFrameProps {
  /** How wide it is at most. Without it a dialog has its usual width, and a sheet the window's. */
  readonly widest?: number;
  readonly children: ReactNode;
}

/** Gives a sheet's content the sheet's own width. It lies over the page, whose frame may be a half. */
export function SheetFrame({ widest, children }: SheetFrameProps) {
  const { width } = useWindowDimensions();
  const height = useWindowHeight();
  const dialog = useDialog();
  const most = widest ?? (dialog ? Tokens.layout.dialogWidth : width);
  const frame = width === 0 ? undefined : { width: Math.min(width, most), height };

  return <Frame.Provider value={frame}>{children}</Frame.Provider>;
}
