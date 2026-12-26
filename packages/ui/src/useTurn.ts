import { useEffect } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { perPoint, perspective, restingAt, showsBack, towards } from "./turning.ts";
import { useSpring } from "./useSpring.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** The finger goes this far sideways before it takes the card, so a tap or a scroll never does. */
const grip = 8;

/** Turns `Turn`'s card: with the finger, and by itself when `turned` changes. */
export function useTurn(turned: boolean, onTurn: (turned: boolean) => void) {
  const spring = useSpring();
  const angle = useSharedValue(turned ? 180 : 0);
  const from = useSharedValue(0);
  // Where it is going, so a turn the finger began isn't sent back by the state that follows it.
  const target = useSharedValue(turned ? 180 : 0);
  const turn = useStableCallback(onTurn);

  useEffect(() => {
    if (showsBack(target.get()) === turned) return;

    const to = towards(target.get(), turned);

    target.set(to);
    angle.set(spring("turn", to));
  }, [angle, target, spring, turned]);

  const pan = usePanGesture({
    activeOffsetX: [-grip, grip],
    failOffsetY: [-grip, grip],
    onActivate: () => {
      "worklet";

      from.set(angle.get());
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      angle.set(from.get() + translationX * perPoint);
    },
    onDeactivate: ({ velocityX, canceled }) => {
      "worklet";

      const to = canceled ? target.get() : restingAt(angle.get(), velocityX);
      const changes = showsBack(to) !== showsBack(target.get());

      target.set(to);
      angle.set(spring("turn", to, canceled ? 0 : velocityX * perPoint));

      if (changes) scheduleOnRN(turn, showsBack(to));
    },
  });

  // Only the side that faces the eye is drawn, on every frame: Android has drawn the back of a view
  // that `backfaceVisibility` should hide.
  return {
    pan,
    frontUp: useAnimatedStyle(() => ({
      opacity: showsBack(angle.get()) ? 0 : 1,
      transform: [{ perspective }, { rotateY: `${String(angle.get())}deg` }],
    })),
    backUp: useAnimatedStyle(() => ({
      opacity: showsBack(angle.get()) ? 1 : 0,
      transform: [{ perspective }, { rotateY: `${String(angle.get() + 180)}deg` }],
    })),
  };
}
