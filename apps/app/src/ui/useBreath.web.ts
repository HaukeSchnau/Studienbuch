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

    const stop = () => clearTimeout(timer);

    const again = () => {
      stop();
      timer = start();
    };

    // A press that lasts would otherwise end on the button once it counts.
    globalThis.addEventListener("pointerdown", stop, { capture: true });
    globalThis.addEventListener("pointerup", again, { capture: true });
    globalThis.addEventListener("pointercancel", again, { capture: true });

    return () => {
      stop();
      globalThis.removeEventListener("pointerdown", stop, { capture: true });
      globalThis.removeEventListener("pointerup", again, { capture: true });
      globalThis.removeEventListener("pointercancel", again, { capture: true });
    };
  }, [waits]);

  return waits;
}
