import { useLayoutEffect, useRef } from "react";
import type { GestureResponderEvent } from "react-native";
import { usePanGesture } from "react-native-gesture-handler";
import { useAnimatedReaction, useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { follow, nearest, settle, step } from "./dialing.ts";
import { useSpring } from "./useSpring.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** The finger goes this far sideways before it takes the dial, so a tap or a scroll never does. */
const grip = 6;

/**
 * Turns `Dial` on the phones. `onReach` hears each value under the finger, and as it lets go the one
 * the dial runs out to, at once: what is saved a moment later is never a number in passing. `onTick`
 * hears every number that passes the mark, also as the dial runs out. A value from elsewhere, such as
 * a tapped number, turns it there on its spring.
 */
export function useDial(
  index: number,
  count: number,
  { onReach, onTick }: { readonly onReach: (index: number) => void; readonly onTick: () => void },
) {
  const spring = useSpring();
  // The value the finger set last. It comes back as `index`, and the dial is already on its way there.
  const sent = useRef(index);
  // Where a touch began, as long as it hasn't become a turn.
  const touched = useRef<{ readonly x: number; readonly y: number }>(undefined);
  // The place under the mark, with fractions between two values.
  const at = useSharedValue(index);
  const from = useSharedValue(index);
  const held = useSharedValue(false);

  const tick = useStableCallback(onTick);

  const reach = useStableCallback((to: number) => {
    sent.current = to;
    onReach(to);
  });

  // Before anything else runs: a later value from the finger would otherwise already be in `sent`, and
  // the echo of the one before it would pull the dial back.
  useLayoutEffect(() => {
    if (sent.current === index) return;

    sent.current = index;
    at.set(spring("dial", index));
  }, [at, spring, index]);

  useAnimatedReaction(
    () => nearest(at.get(), count),
    (now, before) => {
      if (before === null || now === before) return;

      scheduleOnRN(tick);

      if (held.get()) scheduleOnRN(reach, now);
    },
  );

  const pan = usePanGesture({
    activeOffsetX: [-grip, grip],
    failOffsetY: [-2 * grip, 2 * grip],
    onActivate: () => {
      "worklet";

      from.set(at.get());
      held.set(true);
    },
    onUpdate: ({ translationX }) => {
      "worklet";

      at.set(follow(from.get(), translationX, count));
    },
    onDeactivate: ({ velocityX, canceled }) => {
      "worklet";

      const to = settle(at.get(), canceled ? 0 : velocityX, count);

      held.set(false);
      scheduleOnRN(reach, to);
      at.set(spring("dial", to, canceled ? 0 : -velocityX / step));
    },
  });

  return {
    pan,
    at,
    strip: useAnimatedStyle(() => ({ transform: [{ translateX: -at.get() * step }] })),
    // A finger that turns the dial presses no number under it, and one that only trembles still does.
    responder: {
      onStartShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) => {
        touched.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };

        return false;
      },
      onMoveShouldSetResponderCapture: ({ nativeEvent }: GestureResponderEvent) =>
        touched.current !== undefined && Math.abs(nativeEvent.pageX - touched.current.x) > grip,
    },
  };
}
