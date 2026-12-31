/** How much room a page stands in, which is less than the window beside a rail or another page. */
import { createContext, use, useSyncExternalStore } from "react";
import { useWindowDimensions } from "react-native";

import { Tokens } from "./Tokens.ts";

export * as Frame from "./Frame.ts";

export interface Frame {
  readonly width: number;
  /**
   * The window's, or a page's share of it. It counts what bars and banners cover, so none of them
   * coming or going turns one page into two.
   */
  readonly height: number;
  /**
   * Where the window's middle lies in it, from its left. A rail beside it moves that off its own middle.
   */
  readonly middle?: number;
}

const Around = createContext<Frame | undefined>(undefined);

/**
 * Gives what is inside less room than the window. Work it out from the frame around it rather than
 * measure it, so a page has its new width in the frame a phone unfolds in.
 */
export const Provider = Around.Provider;

/** Around a page's picture of a phone, which the page may zoom and tilt. */
export const Pictured = createContext(false);

/** A phone, for a page that is prerendered without a window: React Native for the web gives 0 then. */
export const unknown: Frame = { width: Tokens.layout.phoneWidth, height: 844 };

const never = () => () => {};

/**
 * The frame a page or a part of it stands in: the window, unless something gave it less. The browser's
 * first render of a prerendered page must draw the same as that, so it knows no window either.
 */
export function useFrame(): Frame {
  const around = use(Around);
  const { width, height } = useWindowDimensions();

  const hydrated = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );

  return around ?? (hydrated && width > 0 ? { width, height } : unknown);
}
