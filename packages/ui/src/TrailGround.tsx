import { StyleSheet } from "react-native";

import { Theme } from "./Theme.ts";
import { Vector } from "./Vector.tsx";
import { above, hill, line, path } from "./wave.ts";

/** The line's own thickness. */
const thick = 7;

/**
 * The ground under a trail: the paler hill, the canvas below the line, and the line itself. It
 * reaches a point past the bottom, so no row of the hero's green shows there.
 */
export function TrailGround({
  width,
  height,
}: {
  readonly width: number;
  readonly height: number;
}) {
  const { color } = Theme.useTheme();
  const bottom = height + above + 1;
  const down = `L${String(width + 30)} ${String(bottom)}L-30 ${String(bottom)}Z`;

  // The hill is no paler than this, because the words' last line reaches over it: 3:1 with white.
  return (
    <Vector
      style={styles.ground}
      width={width}
      height={bottom}
      viewBox={`0 0 ${String(width)} ${String(bottom)}`}
      paths={[
        { d: path(hill, width, above) + down, fill: "rgba(255, 255, 255, 0.06)" },
        { d: path(line, width, above) + down, fill: color.canvas },
        { d: path(line, width, above), stroke: color.waveAhead, strokeWidth: thick },
      ]}
    />
  );
}

/** The line alone, in another colour, for the part of it that is over. */
export function TrailLine({ width, color }: { readonly width: number; readonly color: string }) {
  return (
    <Vector
      width={width}
      height={lineHeight}
      viewBox={`0 0 ${String(width)} ${String(lineHeight)}`}
      paths={[{ d: path(line, width), stroke: color, strokeWidth: thick }]}
    />
  );
}

/** Below the line's lowest point, its thickness included. */
const lineHeight = 100;

const styles = StyleSheet.create({ ground: { position: "absolute", top: -above, left: 0 } });
