import { View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Path } from "react-native-svg";

export interface VectorPath {
  readonly d: string;
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
}

export interface VectorProps {
  readonly width: number | `${number}%`;
  readonly height: number | `${number}%`;
  readonly viewBox: string;
  /**
   * SVG's own: "none" stretches the drawing to the box, as the swoosh does, and "xMidYMax slice"
   * covers the box from the bottom up and leaves out what sticks out. Without it, all of it shows.
   */
  readonly preserveAspectRatio?: "none" | "xMidYMax slice";
  readonly paths: ReadonlyArray<VectorPath>;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * A decorative drawing of paths: glyphs, the swoosh, the panel's fold. The phones draw it with
 * react-native-svg, the web with the DOM's own `<svg>` (Vector.web.tsx).
 */
export function Vector({ width, height, viewBox, preserveAspectRatio, paths, style }: VectorProps) {
  return (
    <View aria-hidden pointerEvents="none" style={[{ width, height }, style]}>
      <Svg width="100%" height="100%" viewBox={viewBox} preserveAspectRatio={preserveAspectRatio}>
        {paths.map((path) => (
          <Path
            key={path.d}
            d={path.d}
            fill={path.fill ?? "none"}
            stroke={path.stroke}
            strokeWidth={path.strokeWidth}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </Svg>
    </View>
  );
}
