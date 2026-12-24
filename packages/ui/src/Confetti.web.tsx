/// <reference lib="dom" />
import { createPortal } from "react-dom";

import type { ConfettiProps } from "./Confetti.tsx";
import { usePaper } from "./usePaper.web.ts";

/** Confetti.tsx on the web: a canvas over the whole window, there only while paper flies. */
export function Confetti(props: ConfettiProps) {
  const canvas = usePaper(props);

  return props.bursts.length === 0
    ? null
    : createPortal(
        <canvas
          ref={canvas}
          aria-hidden
          style={{
            position: "fixed",
            inset: 0,
            width: "100%",
            height: "100%",
            pointerEvents: "none",
          }}
        />,
        document.body,
      );
}
