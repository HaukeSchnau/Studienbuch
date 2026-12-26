import { StyleSheet } from "react-native";

import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";
import { Vector } from "./Vector.tsx";
import { path } from "./wave.ts";
import { height, walker, way } from "./way.ts";

/** What a way's box shows: the paler hill, the ground below the line and the line still ahead. */
export function WayGround({ width }: { readonly width: number }) {
  const { color } = Theme.useTheme();
  const down = `L${String(width + 30)} ${String(height)}L-30 ${String(height)}Z`;

  return (
    <Vector
      preserveAspectRatio="none"
      width="100%"
      height="100%"
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      paths={[
        { d: path(way, "hill", width) + down, fill: "rgba(255, 255, 255, 0.1)" },
        { d: path(way, "line", width) + down, fill: color.canvas },
        { d: path(way, "line", width), stroke: color.waveAhead, strokeWidth: way.thick },
      ]}
    />
  );
}

/** The line alone, for the part of the way that is done. */
export function WayLine({ width }: { readonly width: number }) {
  const { color } = Theme.useTheme();

  return (
    <Vector
      preserveAspectRatio="none"
      width={width}
      height="100%"
      viewBox={`0 0 ${String(width)} ${String(height)}`}
      paths={[{ d: path(way, "line", width), stroke: color.heroEdge, strokeWidth: way.thick }]}
    />
  );
}

/** How much of what scrolls above fades out. */
const fade = 20;

/** The strip that is left of the wave where a screen has no room for it. */
const strip = 24;

export const wayStyles = StyleSheet.create({
  // It gives way long before a scroll view beside it does.
  way: { flexBasis: height, flexShrink: 1000, minHeight: strip, marginBottom: -1 },
  gone: { position: "absolute", left: 0, top: 0, bottom: 0, overflow: "hidden" },
  // A point on the line, which whoever walks stands on.
  feet: { position: "absolute", width: 0, height: 0 },
  walker: {
    position: "absolute",
    left: -walker.size / 2,
    top: walker.sink - walker.size,
    width: walker.size,
    height: walker.size,
  },
  // Out of the layout, or it would stick out of the page at the end of the way.
  away: { display: "none" },
  // What scrolls above the wave fades into the sky there instead of being cut.
  fade: { position: "absolute", left: 0, right: 0, top: -fade, height: fade },
  // Over what scrolls away at the top. A step leaves at least this much room above its content.
  fadeIn: { position: "absolute", left: 0, right: 0, top: 0, height: Tokens.space.md },
});
