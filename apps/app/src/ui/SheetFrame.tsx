import { Frame } from "@stu/ui/Frame";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, useWindowDimensions } from "react-native";

/** Whether a sheet lies in the window's middle as a dialog, as on a wide web page. */
export const useDialog = () =>
  useWindowDimensions().width >= Tokens.layout.wideBreakpoint && Platform.OS === "web";

/** Gives a sheet's content the sheet's own width. It lies over the page, whose frame may be a half. */
export function SheetFrame({ children }: { readonly children: ReactNode }) {
  const { width, height } = useWindowDimensions();
  const dialog = useDialog();

  return (
    <Frame.Provider value={{ width: dialog ? Tokens.layout.dialogWidth : width, height }}>
      {children}
    </Frame.Provider>
  );
}
