import { StyleSheet } from "react-native";

import { Theme } from "./Theme.ts";
import { Vector } from "./Vector.tsx";
import { heightsOf, lineAt, path, phoneDownhill, type Swell } from "./wave.ts";

/**
 * The ground under a trail: the paler hill, the canvas below the line, and the line itself. It
 * reaches a point past the bottom, so no row of the hero's green shows there.
 */
export function TrailGround({
  swell,
  width,
  height,
  snow,
}: {
  readonly swell: Swell;
  readonly width: number;
  readonly height: number;
  /** Snow on the ground, down to the canvas, and firs on the hill. */
  readonly snow: boolean;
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
        ...(snow ? firs(width, above, swell) : []),
        {
          d: path(swell, "line", width, above) + down,
          fill: snow ? color.snowGround : color.canvas,
        },
        ...(snow ? [{ d: bank(width, height + above) + down, fill: color.canvas }] : []),
        { d: path(swell, "line", width, above), stroke: color.waveAhead, strokeWidth: thick },
      ]}
    />
  );
}

/** The canvas under the snow, `bottom` being the wave's. */
const bank = (width: number, bottom: number) => {
  const at = (x: number, y: number) => `${((x / 393) * width).toFixed(1)} ${String(bottom + y)}`;

  return `M${at(-24, -4)}C${at(80, -26)} ${at(200, 16)} ${at(417, -20)}`;
};

/** The firs at the right end of the hill, each by its place from there, its foot and its size. */
const trees = [
  [41, 42, 1.1],
  [17, 36, 1.5],
  [65, 48, 0.8],
  [131, 56, 0.65],
  [147, 59, 0.45],
] as const;

const firs = (width: number, above: number, swell: Swell) => {
  // As far behind the line on every swell as on the phone's, which they are placed for.
  const lower = lineAt(0.9, heightsOf(swell)) - lineAt(0.9, heightsOf(phoneDownhill));

  return trees.flatMap(([right, foot, size]) => {
    const at = (x: number, y: number) =>
      `${(width - right + x * size).toFixed(1)} ${(above + lower + foot + y * size).toFixed(1)}`;

    return [
      {
        d: `M${at(0, -34)}L${at(11, -12)}L${at(-11, -12)}ZM${at(0, -24)}L${at(15, 4)}L${at(-15, 4)}Z`,
        fill: "#1F7A2B",
      },
      {
        d: `M${at(0, -34)}L${at(5, -24)}Q${at(0, -20)} ${at(-5, -24)}Z`,
        fill: "rgba(255, 255, 255, 0.85)",
      },
    ];
  });
};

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
