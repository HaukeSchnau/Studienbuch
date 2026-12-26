import { useWindowDimensions } from "react-native";

import { ScreenWidth } from "./ScreenWidth.ts";
import { Tokens } from "./Tokens.ts";

/**
 * Whether text is set so large that a row no longer fits a label beside its value, so layouts stack
 * them: Meine Woche lists days instead of the grid, rows put the value under the label. The web has
 * no font scale, but zooming narrows the window, so a window of WCAG's reflow width or less counts
 * too: a desktop at 200 % from 640 px, or a phone's browser at 135 %. An unknown width doesn't.
 */
export function useLargeText() {
  const { fontScale } = useWindowDimensions();
  const width = ScreenWidth.useScreenWidth() ?? Number.POSITIVE_INFINITY;

  return fontScale >= Tokens.layout.largeTextAtFontScale || width <= Tokens.layout.reflowWidth;
}

/**
 * Whether text is that large on any phone: for a row that fits the narrowest one, but not beside large
 * words. A browser's window of three quarters of that phone holds as little as the phone at large text,
 * so it counts too: a phone of 360 points from 150 % zoom on, one of 390 from 163 %.
 */
export function useLargeFont() {
  const { fontScale } = useWindowDimensions();
  const width = ScreenWidth.useScreenWidth() ?? Number.POSITIVE_INFINITY;

  return (
    fontScale >= Tokens.layout.largeTextAtFontScale || width <= Tokens.layout.reflowWidth * 0.75
  );
}
