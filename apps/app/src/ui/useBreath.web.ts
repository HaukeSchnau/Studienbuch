/// <reference lib="dom" />
import { useEffect, useState } from "react";

import { breath } from "./breath.ts";

/**
 * Whether a question that just opened, and `destroys` something, still waits before it takes that
 * answer: until nobody pressed anywhere for a `breath`, so hammering doesn't reach it either.
 */
export function useBreath(destroys: boolean) {
  const [waits, setWaits] = useState(destroys);

  useEffect(() => {
    if (!waits) return;

    const start = () => setTimeout(() => setWaits(false), breath);
    let timer = start();

    const again = () => {
      clearTimeout(timer);
      timer = start();
    };

    globalThis.addEventListener("pointerdown", again, { capture: true });

    return () => {
      clearTimeout(timer);
      globalThis.removeEventListener("pointerdown", again, { capture: true });
    };
  }, [waits]);

  return waits;
}
