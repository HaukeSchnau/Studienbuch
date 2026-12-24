import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { SwipeRowProps } from "./SwipeRow.tsx";
import { passed, pull } from "./swiping.ts";
import { useSpring } from "./useSpring.ts";

/** The finger goes this far sideways before it takes the row, so a tap or a scroll never does. */
const grip = 8;

/** Moves `SwipeRow`: the gesture, the moving row's style and the band's below it. */
export function useSwipeRow({
  onPass,
  onSwipe,
  disabled = false,
}: Pick<SwipeRowProps, "onPass" | "onSwipe" | "disabled">) {
  const x = useSharedValue(0);
  const past = useSharedValue(false);
  const spring = useSpring();

  const pan = usePanGesture({
    enabled: !disabled,
    activeOffsetX: grip,
    failOffsetY: [-grip, grip],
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
    row: useAnimatedStyle(() => ({ transform: [{ translateX: x.get() }] })),
    band: useAnimatedStyle(() => ({ opacity: x.get() > 0 ? 1 : 0 })),
  };
}
