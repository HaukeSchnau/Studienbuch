import { useEffect, useRef } from "react";
import type { GestureResponderEvent } from "react-native";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { type Ends, follow, grip, turn } from "./paging.ts";
import { useLayout } from "./useLayout.ts";
import { useSpring } from "./useSpring.ts";

/**
 * Moves `Pager`'s pages: the gesture, the handlers for the window around them, the moving style, and
 * the width the pages need. `onTouch` hears a finger before it moves anything, with the page that
 * shows or is about to.
 */
export function usePaging(
  page: number,
  ends: Ends,
  onTurn: (page: number) => void,
  onTouch: (going: number) => void,
) {
  const { layout, onLayout } = useLayout();
  const width = layout?.width ?? 0;
  const spring = useSpring();
  // Which page stands in the window, with fractions between two.
  const at = useSharedValue(page);
  // Where `at` was as the finger took it, `undefined` without a drag, and where it is going.
  const from = useSharedValue<number | undefined>(undefined);
  const target = useSharedValue(page);
  // The same page for `onTouch`, which mustn't wait for the UI thread.
  const going = useRef(page);

  const turnTo = (to: number) => {
    going.current = to;
    onTurn(to);
  };

  useEffect(() => {
    going.current = page;

    // The finger brought it here, and it is settling with the finger's speed.
    if (target.get() === page) return;

    // Something else turned the page, such as "Heute", and a drag that goes on would tear it back.
    from.set(undefined);

    // Only neighbours are drawn, so a page further off comes in from the side.
    if (Math.abs(page - at.get()) > 1) at.set(page - Math.sign(page - at.get()));

    target.set(page);
    at.set(spring("page", page));
  }, [at, from, target, spring, page]);

  const pan = usePanGesture({
    activeOffsetX: [-grip, grip],
    failOffsetY: [-grip, grip],
    onActivate: () => {
      "worklet";

      from.set(at.get());
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      const start = from.get();

      if (start !== undefined) at.set(start - follow(translationX, ends) / width);
    },
    onDeactivate: ({ translationX, velocityX, canceled }) => {
      "worklet";

      if (from.get() === undefined) return;

      from.set(undefined);

      const heading = target.get();

      // Until the screen has drawn the page of the last turn, a swipe turns no further.
      const to =
        canceled || heading !== page ? heading : page + turn(translationX, velocityX, width, ends);

      target.set(to);
      at.set(spring("page", to, canceled ? 0 : -velocityX / width));

      if (to !== heading) scheduleOnRN(turnTo, to);
    },
  });

  return {
    pan,
    window: {
      onTouchStart: () => onTouch(going.current),
      // A lesson under the finger gives up its press as the pages take the finger. The gesture should
      // see to that, but on iOS 27 Gesture Handler 3.3 leaves the press alive.
      onMoveShouldSetResponderCapture: ({ nativeEvent, touchHistory }: GestureResponderEvent) => {
        const start = touchHistory.touchBank[nativeEvent.identifier]?.startPageX;

        return start !== undefined && Math.abs(nativeEvent.pageX - start) > grip;
      },
    },
    onLayout,
    width: layout?.width,
    track: useAnimatedStyle(() => ({ transform: [{ translateX: -at.get() * width }] })),
  };
}
