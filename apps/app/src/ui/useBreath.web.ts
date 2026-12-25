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
