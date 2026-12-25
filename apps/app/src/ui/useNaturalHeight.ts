import { useEffect, useState } from "react";
import { PixelRatio, Platform } from "react-native";

/** Milliseconds a keyboard takes to go, with room to spare on a slow phone. */
const goes = 450;

/**
 * How tall a fitted sheet is by its content and its footer, besides `chrome` and at most `most`:
 * `undefined` until both are measured. On Android it is a pixel less until the `keyboard` has gone:
 * the system sheet caps a new height by how far the keyboard lifts it, even while that closes, and
 * only looks again when the height changes.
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
  const [lifted, setLifted] = useState(false);

  if (Platform.OS === "android" && keyboard > 0 && !lifted) setLifted(true);

  useEffect(() => {
    if (!lifted || keyboard > 0) return;

    const timer = setTimeout(() => setLifted(false), goes);

    return () => clearTimeout(timer);
  }, [lifted, keyboard]);

  const height =
    content === undefined || footer === undefined
      ? undefined
      : Math.min(most, chrome + content + footer) - (lifted ? 1 / PixelRatio.get() : 0);

  return { height, onContent, onFooter };
}
