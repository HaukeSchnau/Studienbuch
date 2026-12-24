import { useEffect } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { type Ends, follow, turn } from "./paging.ts";
import { useLayout } from "./useLayout.ts";
import { useSpring } from "./useSpring.ts";

/** The finger goes this far sideways before it takes the pages, so a tap or a scroll never does. */
const grip = 8;

/** Moves `Pager`'s pages: the gesture, the moving style, and the width the pages need. */
export function usePaging(page: number, ends: Ends, onTurn: (page: number) => void) {
  const { layout, onLayout } = useLayout();
  const width = layout?.width ?? 0;
  const spring = useSpring();
  // Which page stands in the window, with fractions between two.
  const at = useSharedValue(page);
  // Where `at` was as the finger took it, and where it is going.
  const from = useSharedValue(page);
  const target = useSharedValue(page);

  useEffect(() => {
    // The finger brought it here, and it is settling with the finger's speed.
    if (target.get() === page) return;

    // Only neighbours are drawn, so a page further off comes in from the side.
    if (Math.abs(page - at.get()) > 1) at.set(page - Math.sign(page - at.get()));

    target.set(page);
    at.set(spring("page", page));
  }, [at, target, spring, page]);

  const pan = usePanGesture({
    activeOffsetX: [-grip, grip],
    failOffsetY: [-grip, grip],
    onActivate: () => {
      "worklet";

      from.set(at.get());
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      at.set(from.get() - follow(translationX, ends) / width);
    },
    onDeactivate: ({ translationX, velocityX, canceled }) => {
      "worklet";

      const going = target.get();

      // Until the screen has drawn the page of the last turn, a swipe turns no further.
      const to =
        canceled || going !== page ? going : page + turn(translationX, velocityX, width, ends);

      target.set(to);
      at.set(spring("page", to, canceled ? 0 : -velocityX / width));

      if (to !== going) scheduleOnRN(onTurn, to);
    },
  });

  return {
    pan,
    onLayout,
    width: layout?.width,
    track: useAnimatedStyle(() => ({ transform: [{ translateX: -at.get() * width }] })),
  };
}
