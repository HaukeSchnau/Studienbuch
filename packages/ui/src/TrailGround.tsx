import { StyleSheet } from "react-native";

import { Theme } from "./Theme.ts";
import { Vector } from "./Vector.tsx";
import { path, type Swell } from "./wave.ts";

/**
 * The ground under a trail: the paler hill, the canvas below the line, and the line itself. It
 * reaches a point past the bottom, so no row of the hero's green shows there.
 */
export function TrailGround({
  swell,
  width,
  height,
}: {
  readonly swell: Swell;
  readonly width: number;
  readonly height: number;
}) {
  const { color } = Theme.useTheme();
  const { above, thick } = swell;
  const bottom = height + above + 1;
  const down = `L${String(width + 30)} ${String(bottom)}L-30 ${String(bottom)}Z`;

  // The hill is no paler than this, because the words' last line reaches over it: 3:1 with white.
  return (
    <Vector
      style={[styles.ground, { top: -above }]}
      width={width}
      height={bottom}
      viewBox={`0 0 ${String(width)} ${String(bottom)}`}
      paths={[
        { d: path(swell, "hill", width, above) + down, fill: "rgba(255, 255, 255, 0.06)" },
        { d: path(swell, "line", width, above) + down, fill: color.canvas },
        { d: path(swell, "line", width, above), stroke: color.waveAhead, strokeWidth: thick },
      ]}
    />
  );
}

/** The line alone, in another colour, for the part of it that is over. */
export function TrailLine({
  swell,
  width,
  color,
}: {
  readonly swell: Swell;
  readonly width: number;
  readonly color: string;
}) {
  return (
    <Vector
      width={width}
      height={swell.floor}
      viewBox={`0 0 ${String(width)} ${String(swell.floor)}`}
      paths={[{ d: path(swell, "line", width), stroke: color, strokeWidth: swell.thick }]}
    />
  );
}

const styles = StyleSheet.create({ ground: { position: "absolute", left: 0 } });
