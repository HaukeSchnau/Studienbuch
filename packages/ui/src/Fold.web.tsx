import type { FoldProps } from "./Fold.tsx";
import { Springs } from "./Springs.ts";
import { useArrived } from "./useArrived.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/**
 * Fold.tsx on the web, as a CSS transition of a grid's one row, the height that CSS moves without
 * knowing the content's. React Native's styles have no grid, hence the plain elements.
 */
export function Fold({ open, arrives = false, closesAfter = 0, children }: FoldProps) {
  const still = useReducedMotion();
  const room = useArrived(arrives) && open;

  return (
    <div
      style={{
        display: "grid",
        // The column is as wide as the list, not as the longest word.
        gridTemplateColumns: "minmax(0, 1fr)",
        gridTemplateRows: room ? "1fr" : "0fr",
        opacity: room ? 1 : 0,
        transitionProperty: "grid-template-rows, opacity",
        transitionDelay: `${String(open ? 0 : closesAfter)}ms`,
        ...(still ? { transitionDuration: "0ms" } : spring),
      }}
    >
      {/* Clipped only while it moves, so a focus ring and a hopping sticker show whole. */}
      <div style={{ minHeight: 0, overflow: room ? "visible" : "hidden" }}>{children}</div>
    </div>
  );
}

const spring = Springs.css("rowClose");
