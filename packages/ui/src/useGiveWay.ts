import { useState } from "react";
import type { GestureResponderEvent, PressableProps } from "react-native";
import {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { Tokens } from "./Tokens.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";

/** What `Press` adds to a pressable: whether it is held, its scale, and the handlers that move it. */
export function useGiveWay(
  gives: keyof typeof Tokens.motion.press.scale,
  { onPressIn, onPressOut }: Pick<PressableProps, "onPressIn" | "onPressOut">,
) {
  const [pressed, setPressed] = useState(false);
  const still = useReducedMotion();
  const spring = useSpring();
  const size = useSharedValue(1);

  return {
    state: { pressed, hovered: false },
    scale: useAnimatedStyle(() => ({ transform: [{ scale: size.get() }] })),
    handlers: {
      onPressIn: (event: GestureResponderEvent) => {
        const { scale, duration } = Tokens.motion.press;

        setPressed(true);
        size.set(
          still
            ? scale[gives]
            : withTiming(scale[gives], { duration, reduceMotion: ReduceMotion.Never }),
        );
        onPressIn?.(event);
      },
      onPressOut: (event: GestureResponderEvent) => {
        setPressed(false);
        size.set(spring("release", 1));
        onPressOut?.(event);
      },
    },
  };
}
