import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { grip } from "./paging.ts";
import type { SwipeRowProps } from "./SwipeRow.tsx";
import { passed, pull } from "./swiping.ts";
import { useSpring } from "./useSpring.ts";

export interface Swipe extends Pick<SwipeRowProps, "onPass" | "onSwipe" | "disabled"> {
  /** Degrees it turns for each point it moves, as a sheet of paper does. */
  readonly turn?: number;
  /** Points at the view's left where no swipe starts, so the way back from the screen's edge does. */
  readonly edge?: number;
}

/**
 * Moves `SwipeRow` and `Push`: the gesture, the moving view's style, and that of the band below a row.
 */
export function useSwipeRow({ onPass, onSwipe, disabled = false, turn = 0, edge = 0 }: Swipe) {
  const x = useSharedValue(0);
  const past = useSharedValue(false);
  const spring = useSpring();

  const pan = usePanGesture({
    enabled: !disabled,
    activeOffsetX: grip,
    failOffsetY: [-grip, grip],
    hitSlop: { left: -edge },
    onActivate: () => {
      "worklet";

      past.set(false);
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      x.set(pull(translationX));

      const now = passed(translationX);

      if (now === past.get()) return;

      past.set(now);
      scheduleOnRN(onPass, now);
    },
    onDeactivate: ({ canceled }) => {
      "worklet";

      x.set(spring("rowBack", 0));

      if (!canceled && past.get()) scheduleOnRN(onSwipe);
    },
  });

  return {
    pan,
    row: useAnimatedStyle(() => ({
      transform: [{ translateX: x.get() }, { rotate: `${String(x.get() * turn)}deg` }],
    })),
    band: useAnimatedStyle(() => ({ opacity: x.get() > 0 ? 1 : 0 })),
  };
}
