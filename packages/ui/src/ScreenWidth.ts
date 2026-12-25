/** How wide the screen is that something is drawn on. */
import { createContext, use, useSyncExternalStore } from "react";
import { useWindowDimensions } from "react-native";

export * as ScreenWidth from "./ScreenWidth.ts";

/** Gives what is inside a screen that isn't the window: a page's picture of a phone. */
export const Pictured = createContext<number | undefined>(undefined);

const never = () => () => {};

/**
 * The screen's width, `undefined` while nobody knows it: a page is prerendered without a window, and
 * the browser's first render of it must draw the same.
 */
export function useScreenWidth() {
  const pictured = use(Pictured);
  const { width } = useWindowDimensions();

  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  return pictured ?? (hydrated ? width : undefined);
}
