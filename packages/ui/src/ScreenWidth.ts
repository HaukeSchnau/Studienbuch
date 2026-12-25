/** How wide the screen is that something is drawn on. */
import { createContext, use } from "react";
import { useWindowDimensions } from "react-native";

export * as ScreenWidth from "./ScreenWidth.ts";

/** Gives what is inside a screen that isn't the window: a page's picture of a phone. */
export const Pictured = createContext<number | undefined>(undefined);

/**
 * The screen's width, `undefined` while nobody knows it: a page is prerendered without a window,
 * whose width React Native for the web then gives as 0.
 */
export function useScreenWidth() {
  const pictured = use(Pictured);
  const { width } = useWindowDimensions();

  return pictured ?? (width === 0 ? undefined : width);
}
