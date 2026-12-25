/// <reference lib="dom" />
import { type ComponentRef, useRef, useState } from "react";
import type { KeyDownEvent, View } from "react-native";

import { follow, nearest, settle, step } from "./dialing.ts";
import { moves } from "./moves.web.ts";
import { useDrag } from "./useDrag.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** A second digit this soon after the first makes one number, as "1" and "2" make 12, in ms. */
const together = 900;

/**
 * Turns `Dial` in the browser: the finger or the mouse, the arrow keys, Home and End, and a number
 * typed while the dial has the focus. `onReach` hears each value it comes to.
 */
export function useDial(
  index: number,
  /** Whether a value is chosen, or the dial only rests at `index`. */
  chosen: boolean,
  values: ReadonlyArray<number>,
  onReach: (index: number) => void,
) {
  const count = values.length;
  const still = useReducedMotion();
  const ref = useRef<ComponentRef<typeof View>>(null);
  const from = useRef(index);
  const typed = useRef({ text: "", time: 0 });
  // Where the finger holds it, `undefined` while it rests or runs out.
  const [held, setHeld] = useState<number>();

  const drag = useDrag({
    axis: "x",
    onTake: () => {
      const element: unknown = ref.current;

      from.current = index;

      return element instanceof HTMLElement ? element : undefined;
    },
    onMove: (by) => {
      const at = follow(from.current, by, count);

      setHeld(at);
      onReach(nearest(at, count));
    },
    onRelease: ({ by, speed }) => {
      setHeld(undefined);
      onReach(settle(follow(from.current, by, count), speed, count));
    },
  });

  const onKeyDown = (event: KeyDownEvent) => {
    const { key } = event.nativeEvent;

    // From a dial nobody turned yet, an arrow takes the value it stands on.
    const by = chosen ? 1 : 0;

    const to = {
      ArrowRight: index + by,
      ArrowUp: index + by,
      ArrowLeft: index - by,
      ArrowDown: index - by,
      Home: 0,
      End: count - 1,
    }[key];

    if (to !== undefined) {
      event.preventDefault();
      onReach(nearest(to, count));

      return;
    }

    if (!/^\d$/u.test(key)) return;

    const goesOn = event.timeStamp - typed.current.time < together;

    const reached = [goesOn ? typed.current.text + key : key, key].find((text) =>
      values.includes(Number(text)),
    );

    typed.current = { text: reached ?? "", time: event.timeStamp };

    if (reached !== undefined) onReach(values.indexOf(Number(reached)));
  };

  return {
    ref,
    handlers: { ...drag, onKeyDown },
    strip: [
      { transform: [{ translateX: -(held ?? index) * step }] },
      held === undefined && !still ? moves("dial") : null,
    ],
  };
}
