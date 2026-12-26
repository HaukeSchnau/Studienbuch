import { ReduceMotion, withSpring } from "react-native-reanimated";

import { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

// A worklet can't carry the module over to the UI thread, since the module holds itself as `Springs`.
const springs = { ...Springs.springs, ...Springs.slow };

/**
 * Moves a shared value on one of the named springs, on the phones: `x.set(spring("tab", 120))`, with
 * the finger's speed as the third argument. It runs on the UI thread too, so a gesture may call it.
 * With reduced motion the value is at its end at once. The web takes the same springs from
 * `Springs.css`.
 */
export function useSpring() {
  const still = useReducedMotion();

  return (name: Springs.SpringName | Springs.SlowName, to: number, velocity = 0) => {
    "worklet";

    return still
      ? to
      : withSpring(to, {
          ...springs[name],
          mass: 1,
          velocity,
          reduceMotion: ReduceMotion.Never,
        });
  };
}
