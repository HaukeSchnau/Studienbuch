import { useEffect, useState } from "react";
import { Platform } from "react-native";

/** Milliseconds a keyboard takes to go, with room to spare on a slow phone. */
const goes = 450;

/**
 * How tall a fitted sheet is by its content and its footer, besides `chrome` and at most `most`:
 * `undefined` until both are measured. A change while the `keyboard` closes waits until it has gone,
 * because Android's system sheet caps a new height by how far the keyboard still lifts it, and doesn't
 * look again.
 */
export function useNaturalHeight({
  chrome,
  most,
  keyboard,
}: {
  readonly chrome: number;
  readonly most: number;
  readonly keyboard: number;
}) {
  const [content, onContent] = useState<number>();
  const [footer, onFooter] = useState<number>();

  const height =
    content === undefined || footer === undefined
      ? undefined
      : Math.min(most, chrome + content + footer);

  const [held, setHeld] = useState({ height, keyboard, closing: false });

  if (held.closing) {
    if (keyboard > 0) setHeld({ height, keyboard, closing: false });
  } else if (held.height !== height || held.keyboard !== keyboard) {
    const closing = Platform.OS === "android" && held.keyboard > 0 && keyboard === 0;

    setHeld({ height: closing ? held.height : height, keyboard, closing });
  }

  useEffect(() => {
    if (!held.closing) return;

    const timer = setTimeout(() => setHeld((now) => ({ ...now, closing: false })), goes);

    return () => clearTimeout(timer);
  }, [held.closing]);

  return { height: held.height, onContent, onFooter };
}
