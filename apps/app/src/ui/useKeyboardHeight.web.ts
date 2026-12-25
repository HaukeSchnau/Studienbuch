/// <reference lib="dom" />
import { useEffect, useState } from "react";

/**
 * useKeyboardHeight.ts on the web: how much of the window a phone's keyboard covers. Browsers lay the
 * page out as if it weren't there and shrink only the visual viewport.
 */
export function useKeyboardHeight() {
  const [height, setHeight] = useState(0);

  useEffect(() => {
    const viewport = window.visualViewport;

    if (viewport === null) return;

    const measure = () => {
      // Pinch zoom shrinks the visual viewport too, without a keyboard.
      const covered =
        viewport.scale > 1 ? 0 : window.innerHeight - viewport.height - viewport.offsetTop;

      setHeight(Math.max(0, Math.round(covered)));
    };

    measure();
    viewport.addEventListener("resize", measure);
    viewport.addEventListener("scroll", measure);

    return () => {
      viewport.removeEventListener("resize", measure);
      viewport.removeEventListener("scroll", measure);
    };
  }, []);

  return height;
}
