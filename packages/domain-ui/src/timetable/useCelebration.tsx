import { Sticker } from "@stu/ui/Sticker";
import { useConfetti } from "@stu/ui/useConfetti";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

import type { DayLine } from "./DayLine.ts";

const { yellow, coral, blueLight, green } = Sticker.color;

/** When each part of it moves, in milliseconds. The lessons land first, then hop off one by one. */
export const moments = {
  hops: (index: number) => 900 + index * 130,
  rises: 1500,
  paper: 2300,
  lands: 500,
  over: { off: 4200, late: 1300 },
};

/**
 * How the wave celebrates `news`, once: `onCelebrated` hears when it is over, or at once with reduced
 * motion, which shows the picture it ends with. Draw `layer` last, and give the sun `sun`.
 */
export function useCelebration(
  news: DayLine.News | undefined,
  celebrates: boolean,
  onCelebrated: (() => void) | undefined,
) {
  const sun = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const { burst, layer } = useConfetti();
  const kind = news === undefined || !celebrates ? undefined : news === "off" ? "off" : "late";
  const throws = useStableCallback(() => burst(sun, { colors: [yellow, coral, blueLight, green] }));
  const done = useStableCallback(() => onCelebrated?.());

  useEffect(() => {
    if (kind === undefined) return;

    const paper = kind === "off" && !still ? setTimeout(throws, moments.paper) : undefined;
    const over = setTimeout(done, still ? 0 : moments.over[kind]);

    return () => {
      clearTimeout(paper);
      clearTimeout(over);
    };
  }, [kind, still, throws, done]);

  return { sun, layer, plays: kind !== undefined && !still };
}
