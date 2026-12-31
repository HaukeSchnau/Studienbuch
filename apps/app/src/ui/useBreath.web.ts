/// <reference lib="dom" />
import { useEffect, useState } from "react";

/**
 * How long a question stands, in ms, before it takes the answer that destroys something: the second
 * click of a double one may land on it.
 */
const breath = 500;

/**
 * Whether a question that just opened, and `destroys` something, still waits before it takes that
 * answer: until nobody pressed anywhere for a `breath`, so hammering doesn't reach it either.
 * The phones draw their own alert, which closes with any press, so they don't wait.
 */
export function useBreath(destroys: boolean) {
  const [waits, setWaits] = useState(destroys);

  useEffect(() => {
    if (!waits) return;

    const start = () => setTimeout(() => setWaits(false), breath);
    let timer = start();

    // The fingers and the mouse that are down. The answer waits until the last of them has let go.
    const down = new Set<number>();

    const stop = () => clearTimeout(timer);

    const press = ({ pointerId }: PointerEvent) => {
      down.add(pointerId);
      stop();
    };

    const release = ({ pointerId }: PointerEvent) => {
      down.delete(pointerId);
      stop();

      if (down.size === 0) timer = start();
    };

    // A press that lasts would otherwise end on the button once it counts.
    globalThis.addEventListener("pointerdown", press, { capture: true });
    globalThis.addEventListener("pointerup", release, { capture: true });
    globalThis.addEventListener("pointercancel", release, { capture: true });

    return () => {
      stop();
      globalThis.removeEventListener("pointerdown", press, { capture: true });
      globalThis.removeEventListener("pointerup", release, { capture: true });
      globalThis.removeEventListener("pointercancel", release, { capture: true });
    };
  }, [waits]);

  return waits;
}
