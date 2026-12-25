import { useEffect, useRef } from "react";
import { usePanGesture } from "react-native-gesture-handler";
import {
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { TrailProps } from "./Trail.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";
import { useStableCallback } from "./useStableCallback.ts";
import { type Crowd, heightsOf, lineAt, nextStop, partAt, pose, slopeAt, within } from "./wave.ts";

/** The finger goes this far sideways before it takes the marker, so a tap or a scroll never does. */
const grip = 8;

/** The marker stays where the finger left it for this long, in ms. */
const stays = 900;

/** It stays longer where a screen reader moved it, which has yet to read it out. */
const staysForReader = 10_000;

/** Where the marker comes in from. */
const outside = -10;

/** Moves `Trail`'s marker: the gesture, its place, and what a screen reader's swipes do. */
export function useTrail({
  swell,
  width,
  rest,
  from,
  to,
  ends,
  stops,
  bare = false,
  onTake,
  onPart,
}: TrailProps) {
  const line = heightsOf(swell);
  const spring = useSpring();
  const still = useReducedMotion();
  const at = useSharedValue(still ? rest : outside);
  // Where the marker was as the finger took it, and the part it was in last.
  const start = useSharedValue(0);
  const part = useSharedValue(-1);
  const held = useRef(false);
  // Where a screen reader sent the marker, which counts as there while it is on its way.
  const sent = useRef<number>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  // The gesture's last call may arrive from the UI thread after the screen has gone.
  const gone = useRef(false);

  useEffect(() => {
    // Without a marker nothing holds it, so the next day's starts at its own now.
    if (bare) held.current = false;

    if (!held.current) at.set(spring("marker", rest));
  }, [at, spring, rest, bare]);

  useEffect(() => {
    gone.current = false;

    return () => {
      gone.current = true;
      clearTimeout(timer.current);
    };
  }, []);

  // Stable, so it takes the marker to where it rests by then, which a new minute or day has moved.
  const back = useStableCallback(() => {
    held.current = false;
    sent.current = undefined;
    at.set(spring("marker", rest));
    onPart(undefined);
  });

  const take = useStableCallback((here: number) => {
    clearTimeout(timer.current);
    held.current = true;
    sent.current = undefined;
    onTake(here);
  });

  const enter = useStableCallback((next: number) => onPart(next));

  const leave = useStableCallback((after: number) => {
    clearTimeout(timer.current);

    if (!gone.current) timer.current = setTimeout(back, after);
  });

  const pan = usePanGesture({
    enabled: !bare,
    activeOffsetX: [-grip, grip],
    failOffsetY: [-grip, grip],
    onActivate: ({ x }) => {
      "worklet";

      // The marker comes to the finger over the first points of its way.
      start.set(at.get() - x);
      const here = partAt(at.get(), ends);

      part.set(here);
      scheduleOnRN(take, here);
    },
    onUpdate: ({ x }) => {
      "worklet";

      // What still lies between marker and finger closes by a quarter with each move.
      start.set(start.get() * 0.75);

      const next = within(x + start.get(), from, to);
      const reached = partAt(next, ends);

      at.set(next);

      if (reached !== part.get()) {
        part.set(reached);
        scheduleOnRN(enter, reached);
      }
    },
    onDeactivate: () => {
      "worklet";

      scheduleOnRN(leave, stays);
    },
  });

  return {
    pan,
    at,
    marker: useAnimatedStyle(() => ({
      transform: [
        { translateX: at.get() },
        { translateY: lineAt(at.get() / width, line) },
        { rotate: `${String(slopeAt(at.get(), width, line))}deg` },
      ],
    })),
    gone: useAnimatedStyle(() => ({ width: Math.max(0, at.get()) })),
    /** To the next stop on the right for 1, on the left for -1. */
    adjust: (step: 1 | -1) => {
      const next = nextStop(sent.current ?? at.get(), stops, ends, step);

      if (next === undefined) return;

      held.current = true;
      sent.current = next;
      at.set(spring("marker", next));
      onPart(partAt(next, ends));
      leave(staysForReader);
    },
  };
}

/** How a `Rider` stands: it lands after `delay`, grows under the marker and gives way beside it. */
export function useRider(at: SharedValue<number>, x: number, crowd: Crowd, delay: number) {
  const spring = useSpring();
  const still = useReducedMotion();
  const landed = useSharedValue(still ? 1 : 0);

  useEffect(() => {
    landed.set(still ? 1 : withDelay(delay, spring("land", 1)));
  }, [landed, spring, still, delay]);

  return useAnimatedStyle(() => {
    const { scale, aside } = pose(at.get() - x, crowd);

    return { transform: [{ translateX: aside }, { scale: scale * landed.get() }] };
  });
}
