import { useWindowDimensions } from "react-native";

import { Tokens } from "./Tokens.ts";

/**
 * Whether text is set so large that a row no longer fits a label beside its value, so layouts stack
 * them: Meine Woche lists days instead of the grid, rows put the value under the label. The web has
 * no font scale, but zooming narrows the window by the same factor, so a phone's browser at 135 %
 * counts too.
 */
export function useLargeText() {
  const { width, fontScale } = useWindowDimensions();
  const large = Tokens.layout.largeTextAtFontScale;

  return fontScale >= large || Math.round(width * large) <= Tokens.layout.phoneWidth;
}
