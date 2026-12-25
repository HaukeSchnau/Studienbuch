/** How much room a page stands in, which is less than the window beside a rail or another page. */
import { createContext, use } from "react";
import { useWindowDimensions } from "react-native";

export * as Frame from "./Frame.ts";

export interface Frame {
  readonly width: number;
  /**
   * The window's, or a page's share of it. It counts what bars and banners cover, so none of them
   * coming or going turns one page into two.
   */
  readonly height: number;
}

const Around = createContext<Frame | undefined>(undefined);

/**
 * Gives what is inside less room than the window. Work it out from the frame around it rather than
 * measure it, so a page has its new width in the frame a phone unfolds in.
 */
export const Provider = Around.Provider;

/** Around a page's picture of a phone, which the page may zoom and tilt. */
export const Pictured = createContext(false);

const unknown: Frame = { width: Number.POSITIVE_INFINITY, height: Number.POSITIVE_INFINITY };

/**
 * The frame a page or a part of it stands in: the window, unless something gave it less. Endless
 * while nobody knows it: a page is prerendered without a window, whose width React Native for the
 * web then gives as 0.
 */
export function useFrame(): Frame {
  const around = use(Around);
  const { width, height } = useWindowDimensions();

  return around ?? (width === 0 ? unknown : { width, height });
}
