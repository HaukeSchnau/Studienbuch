import { Tokens } from "@stu/ui/Tokens";

/** From where to where something reaches, on one axis. */
export interface Span {
  readonly top: number;
  readonly bottom: number;
}

/**
 * How far to scroll down so that all of `opened` shows in `view`, with some room at the edge: nothing
 * if it does already. Where it is taller than the view, it shows from its top.
 */
export const toShow = (opened: Span, view: Span): number => {
  const below = opened.bottom + Tokens.space.xl - view.bottom;
  const above = opened.top - Tokens.space.xl - view.top;

  return above < 0 ? above : Math.max(0, Math.min(below, above));
};
