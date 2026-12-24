import { useEffect, useState } from "react";

/** Milliseconds a keyboard takes to go, with room to spare on a slow phone. */
const goes = 450;

/**
 * A sheet's `height`, which waits to change until a closing keyboard has gone. Android's system sheet
 * caps a new height by how far the keyboard still lifts it, and doesn't look again.
 */
export function useSteadyHeight(height: number, keyboard: number) {
  const [held, setHeld] = useState({ height, keyboard, closing: false });

  if (held.closing) {
    if (keyboard > 0) setHeld({ height, keyboard, closing: false });
  } else if (held.height !== height || held.keyboard !== keyboard) {
    setHeld(
      held.keyboard > 0 && keyboard === 0
        ? { height: held.height, keyboard, closing: true }
        : { height, keyboard, closing: false },
    );
  }

  useEffect(() => {
    if (!held.closing) return;

    const timer = setTimeout(() => setHeld((now) => ({ ...now, closing: false })), goes);

    return () => clearTimeout(timer);
  }, [held.closing]);

  return held.height;
}
