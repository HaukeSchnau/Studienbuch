import { useEffect } from "react";
import { type StyleProp, View, type ViewStyle } from "react-native";
import {
  createAnimatedComponent,
  Easing,
  useAnimatedProps,
  useSharedValue,
  withDelay,
  withTiming,
} from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useReducedMotion } from "./useReducedMotion.ts";

const AnimatedPath = createAnimatedComponent(Path);

export interface PenProps {
  readonly width: number;
  readonly height: number;
  /** The line, in points from the box's corner. */
  readonly d: string;
  /** At least how long the line is. */
  readonly length: number;
  readonly color: string;
  readonly strokeWidth: number;
  /** Milliseconds before the pen starts. */
  readonly delay: number;
  readonly duration: number;
  readonly style?: StyleProp<ViewStyle>;
}

/**
 * A line that grows along itself once, with a round end, as a pen draws it. For one that turns up or
 * back, which `Wipe` would cut off straight. With reduced motion it is just there.
 */
export function Pen(props: PenProps) {
  const { width, height, d, length, color, strokeWidth, style } = props;

  return (
    <View aria-hidden pointerEvents="none" style={[{ width, height }, style]}>
      <Svg width={width} height={height}>
        <AnimatedPath
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={[length, length]}
          animatedProps={useDrawn(props)}
        />
      </Svg>
    </View>
  );
}

/** How much of the line is still to come, as SVG's dash offset. */
export function useDrawn({ length, delay, duration }: PenProps) {
  const still = useReducedMotion();
  const drawn = useSharedValue(still ? 1 : 0);

  useEffect(() => {
    drawn.set(
      still ? 1 : withDelay(delay, withTiming(1, { duration, easing: Easing.inOut(Easing.cubic) })),
    );
  }, [drawn, still, delay, duration]);

  return useAnimatedProps(() => ({ strokeDashoffset: length * (1 - drawn.get()) }));
}
