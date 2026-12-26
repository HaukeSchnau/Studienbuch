import { useEffect } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { pulled, push, thrown } from "./swinging.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** The finger goes this far sideways before it takes hold, so a scroll never does. */
const grip = 8;

/** Swings `Swing`'s child: the push it comes in with, the finger, and the throw. */
export function useSwing(onPass: (() => void) | undefined) {
  const spring = useSpring();
  const still = useReducedMotion();
  const angle = useSharedValue(0);
  const from = useSharedValue(0);
  const pass = useStableCallback(() => onPass?.());

  useEffect(() => {
    angle.set(spring("swing", 0, still ? 0 : push));
  }, [angle, spring, still]);

  const pan = usePanGesture({
    enabled: !still,
    activeOffsetX: [-grip, grip],
    failOffsetY: [-grip, grip],
    onActivate: () => {
      "worklet";

      from.set(angle.get());
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      const next = pulled(from.get(), translationX);

      if (next * angle.get() < 0) scheduleOnRN(pass);

      angle.set(next);
    },
    onDeactivate: ({ velocityX }) => {
      "worklet";

      angle.set(spring("swing", 0, thrown(velocityX)));
    },
  });

  return {
    pan,
    hanging: useAnimatedStyle(() => ({ transform: [{ rotate: `${String(angle.get())}deg` }] })),
  };
}
