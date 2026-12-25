/** How many pages a frame shows at once, and where the second one stands (new look, round eight). */
import type { Frame } from "./Frame.ts";
import { Tokens } from "./Tokens.ts";

export * as Pages from "./Pages.ts";

/** `Beside` and `Below` say where the second page stands. */
export type Arrangement = "One" | "Beside" | "Below";

/** From here on each of the two is as wide as a phone. */
const roomy = 840;

/** An open fold, about as wide as it is tall. A tablet held upright has less. */
const square = 0.78;

/** Lower than this, as on a phone held sideways, two pages would show their titles alone. */
const least = 480;

/**
 * The one rule for every window, by its size alone: neither the platform nor a fold's crease counts.
 * `large`: the text is so large that rows stack (`useLargeText`).
 */
export function arrange({ width, height }: Frame, large: boolean): Arrangement {
  if (large || width < Tokens.layout.widePage || height < least) return "One";

  return width >= roomy || width >= square * height ? "Beside" : "Below";
}

/**
 * Whether the Übersicht's two lists stand side by side, on its one page. In less, "3 offen" falls under
 * its title and a slip's own title takes two lines. Larger text needs more.
 */
export const listsBeside = ({ width }: Frame, fontScale: number) =>
  width >= 804 * Math.max(1, fontScale);
