import { type ComponentRef, useEffect, useRef, useState } from "react";
import type { View } from "react-native";

import { useReducedMotion } from "./useReducedMotion.ts";

/** A place in the window, in points. */
export interface Place {
  readonly x: number;
  readonly y: number;
}

export interface Landing {
  /** Where it was. */
  readonly from: Place;
  /** Whether the student sees the page. It waits behind another one, such as the sheet it comes from. */
  readonly visible: boolean;
  /** Milliseconds from then until it leaves. */
  readonly delay: number;
}

const home: Place = { x: 0, y: 0 };

/** Measures where `Lands` stands and sends it from its old place to there, once. */
export function useLands({ from, visible, delay }: Landing) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  const [way, setWay] = useState<Place | undefined>(still ? home : undefined);

  const onLayout = () => {
    ref.current?.measureInWindow((x, y) =>
      setWay((known) => known ?? { x: from.x - x, y: from.y - y }),
    );
  };

  const leaves = visible && way !== undefined && way !== home;

  useEffect(() => {
    if (!leaves) return;

    const timer = setTimeout(() => setWay(home), delay);

    return () => clearTimeout(timer);
  }, [leaves, delay]);

  return { ref, onLayout, way };
}
