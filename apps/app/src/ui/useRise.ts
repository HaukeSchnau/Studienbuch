import { grip } from "@stu/ui/paging";
import { Tokens } from "@stu/ui/Tokens";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useSpring } from "@stu/ui/useSpring";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, useEffect, useRef, useState } from "react";
import type { LayoutChangeEvent, View } from "react-native";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { lets, pull } from "./pulling.ts";
import type { RisenSheetProps } from "./RisenSheet.tsx";

const { left, over, size } = Tokens.layout.sheetHead;

/** Milliseconds until the sheet is out of sight. Its spring only settles after that. */
const gone = 260;

/** Where a finger pulls a sheet whose content scrolls: its head and the strip with the grabber. */
const strip = over + Tokens.space.xl;

/**
 * How the phones' `RisenSheet` moves and what it tells of its head's flight. Pass `ref` and `onLayout` to
 * the view that stays in place, and `pan` and `moves` to the one that moves in it.
 */
export function useRise(
  {
    replaces,
    leaves,
    onPulled,
    onHeight,
    onOpening,
    onLaidOut,
    onClosing,
    onClose,
  }: Pick<
    RisenSheetProps,
    | "replaces"
    | "leaves"
    | "onPulled"
    | "onHeight"
    | "onOpening"
    | "onLaidOut"
    | "onClosing"
    | "onClose"
  >,
  tallest: number,
) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const spring = useSpring();
  const [sizes, setSizes] = useState({ room: 0, content: 0 });
  const scrolls = sizes.content > sizes.room + 1;
  // How far below its place it is. Until it is laid out it waits below the page's edge.
  const y = useSharedValue(replaces ? 0 : tallest);
  const height = useSharedValue(0);
  const pulled = useRef(false);
  const opening = useStableCallback(onOpening);
  const close = useStableCallback(onClose);

  const closing = useStableCallback((by?: number, speed?: number) => {
    const place = ref.current?.getBoundingClientRect();

    onClosing(
      by === undefined || place === undefined
        ? undefined
        : { x: place.x + left, y: place.y + by, size },
      speed,
    );
  });

  const letGo = useStableCallback((by: number, speed: number) => {
    pulled.current = true;
    closing(by, speed);
    onPulled();
  });

  useEffect(() => opening(), [opening]);

  useEffect(() => {
    if (!leaves) return undefined;

    if (!pulled.current) {
      closing();
      y.set(spring("sheetClose", height.get()));
    }

    const timer = setTimeout(close, still ? 0 : gone);

    return () => clearTimeout(timer);
  }, [leaves, still, closing, close, spring, y, height]);

  const pan = usePanGesture({
    enabled: !leaves,
    activeOffsetY: [-grip, grip],
    failOffsetX: [-grip, grip],
    ...(scrolls ? { hitSlop: { top: 0, height: strip } } : null),
    onUpdate: ({ translationY }) => {
      "worklet";

      y.set(pull(translationY));
    },
    onDeactivate: ({ translationY, velocityY, canceled }) => {
      "worklet";

      const tall = height.get();

      if (canceled || !lets(translationY, velocityY, tall)) {
        y.set(spring("sheetOpen", 0));

        return;
      }

      y.set(spring("sheetClose", tall, velocityY));
      scheduleOnRN(letGo, translationY, Math.max(0, velocityY));
    },
  });

  return {
    ref,
    pan,
    /** Whether its content is taller than the sheet. */
    scrolls,
    moves: useAnimatedStyle(() => ({ transform: [{ translateY: y.get() }] })),
    onSizes: {
      onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
        setSizes((before) => ({ ...before, room: layout.height })),
      onContentSizeChange: (_: number, content: number) =>
        setSizes((before) => ({ ...before, content })),
    },
    onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      const place = ref.current?.getBoundingClientRect();

      if (height.get() === 0 && !replaces) y.set(spring("sheetOpen", 0));

      height.set(layout.height);
      onHeight(layout.height);

      if (place !== undefined) onLaidOut({ x: place.x + left, y: place.y, size });
    },
  };
}
