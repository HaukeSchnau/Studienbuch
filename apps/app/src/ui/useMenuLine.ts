import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { HeaderHeightContext } from "expo-router/react-navigation";
import { createContext, use } from "react";
import { useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { room } from "./menu-line.ts";

export interface MenuLine {
  readonly top: number;
  /** Where the line's own content starts at the earliest, right of the dots of an iPad's window. */
  readonly left: number;
  /** The points up to the menu for what starts at `from`, at the text's size of the drawing. */
  readonly room: (from: number) => number;
  /** How far the page's content starts below the line's top. */
  readonly height: number;
}

/**
 * That iPadOS's menu may float over the page, and how far the dots of the app's window reach in from its
 * left. Only the tabs have a menu, and inside them iOS no longer tells where the dots are.
 */
export const UnderMenu = createContext<{ readonly dots: number } | undefined>(undefined);

/** Whether `TwoPages` shows the first page's button at the window's right, over the second page. */
export const CornerTaken = createContext(false);

/** iOS starts a page this far below the menu's upper edge: its 44 points and 20 of air. */
const height = 64;

/**
 * The line of iPadOS's menu, whose two sides hold a page's title and buttons. `undefined` where there is
 * none: on every other device, in a window so narrow that iPadOS moves the menu to the bottom, below a
 * `Banner` or iOS's own header, and at large text, whose title needs the page's width.
 */
export function useMenuLine(): MenuLine | undefined {
  const under = use(UnderMenu);
  const header = use(HeaderHeightContext) ?? 0;
  // oxlint-disable-next-line studienbuch/no-window-width -- the menu floats in the window's middle.
  const { width, fontScale } = useWindowDimensions();
  const { top } = useSafeAreaInsets();
  const large = useLargeFont();

  if (
    under === undefined ||
    header > 0 ||
    large ||
    width < Tokens.layout.wideBreakpoint ||
    top <= height
  ) {
    return undefined;
  }

  return {
    top: top - height,
    left: Math.max(Tokens.layout.margin, under.dots + Tokens.space.sm),
    room: (from) => room(width, from) / fontScale,
    height,
  };
}
