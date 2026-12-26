import type { Springs } from "@stu/ui/Springs";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, View } from "react-native";

import { Tokens } from "@stu/ui/Tokens";

import type { RisenSheetProps } from "./RisenSheet.tsx";

const { left, size } = Tokens.layout.sheetHead;

/** Milliseconds until the sheet is out of sight. Its spring only settles after that. */
const gone = 260;

/**
 * How `RisenSheet` moves and what it tells of its head's flight. Pass `ref` and `onLayout` to the view
 * that stays in place, and `y` and `spring` to the one that moves in it.
 */
export function useRise(
  {
    replaces,
    leaves,
    onHeight,
    onOpening,
    onLaidOut,
    onClosing,
    onClose,
  }: Pick<
    RisenSheetProps,
    "replaces" | "leaves" | "onHeight" | "onOpening" | "onLaidOut" | "onClosing" | "onClose"
  >,
  tallest: number,
) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const [height, setHeight] = useState<number | undefined>(undefined);
  const opening = useStableCallback(onOpening);
  const closing = useStableCallback(() => onClosing());
  const close = useStableCallback(onClose);

  useEffect(() => opening(), [opening]);

  useEffect(() => {
    if (!leaves) return undefined;

    closing();

    const timer = setTimeout(close, still ? 0 : gone);

    return () => clearTimeout(timer);
  }, [leaves, still, closing, close]);

  const spring: Springs.SpringName = leaves ? "sheetClose" : "sheetOpen";

  return {
    ref,
    spring,
    // Until it is laid out it waits below the page's edge.
    y: leaves ? (height ?? tallest) : height === undefined && !replaces ? tallest : 0,
    onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      const place = ref.current?.getBoundingClientRect();

      setHeight(layout.height);
      onHeight(layout.height);

      if (place !== undefined) onLaidOut({ x: place.x + left, y: place.y, size });
    },
  };
}
