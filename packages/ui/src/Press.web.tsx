import * as Predicate from "effect/Predicate";
import { Pressable, StyleSheet, View } from "react-native";

import { moves } from "./moves.web.ts";
import type { PressProps } from "./Press.tsx";
import { Tokens } from "./Tokens.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

const { scale, duration } = Tokens.motion.press;

const release = moves("release");

const give = {
  transitionProperty: "transform",
  transitionDuration: `${String(duration)}ms`,
  transitionTimingFunction: "ease-out",
};

/** How far a box scaled to `size` must reach past each edge to cover its full size again. */
const beyond = (size: number) => `${String((1 - 1 / size) * 50)}%` as const;

/**
 * Press.tsx on the web, as a CSS transition, so the web loads no Reanimated. The browser clicks only
 * what lies under the mouse at both ends of a press, so while it is held an empty box keeps the area
 * a press at the edge began on. It stays mounted, because the click comes after the release.
 */
export function Press({ gives = "button", style, children, ...props }: PressProps) {
  const still = useReducedMotion();

  return (
    <Pressable
      {...props}
      style={(state) => [
        Predicate.isFunction(style) ? style(state) : style,
        { transform: [{ scale: state.pressed ? scale[gives] : 1 }] },
        still ? null : state.pressed ? give : release,
      ]}
    >
      {(state) => (
        <>
          {Predicate.isFunction(children) ? children(state) : children}
          <View
            style={[styles.reach, state.pressed ? { inset: beyond(scale[gives]) } : styles.off]}
          />
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  reach: { position: "absolute" },
  off: { inset: 0, pointerEvents: "none" },
});
