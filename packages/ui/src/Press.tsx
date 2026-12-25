import * as Predicate from "effect/Predicate";
import type { ComponentProps } from "react";
import { Pressable } from "react-native";
import { createAnimatedComponent } from "react-native-reanimated";

import { useGiveWay } from "./useGiveWay.ts";

export interface PressProps extends ComponentProps<typeof Pressable> {
  /** How far it gives way: a "button", pill or row a little, a "cell" of a grid or a card more. */
  readonly gives?: "button" | "cell";
}

const AnimatedPressable = createAnimatedComponent(Pressable);

/**
 * React Native's `Pressable` that gives way under the finger and springs back when it lets go. Use it
 * for everything that can be pressed. Its props are the same; `style` keeps the colours of a press,
 * and the scale is this component's.
 */
export function Press({ gives = "button", style, children, ...props }: PressProps) {
  const { state, scale, handlers } = useGiveWay(gives, props);

  return (
    <AnimatedPressable
      {...props}
      {...handlers}
      style={[Predicate.isFunction(style) ? style(state) : style, scale]}
    >
      {Predicate.isFunction(children) ? children(state) : children}
    </AnimatedPressable>
  );
}
