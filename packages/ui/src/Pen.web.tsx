import { View } from "react-native";

import type { PenProps } from "./Pen.tsx";
import { useArrived } from "./useArrived.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** Pen.tsx on the web, as a CSS transition of the DOM's own path. */
export function Pen({
  width,
  height,
  d,
  length,
  color,
  strokeWidth,
  delay,
  duration,
  style,
}: PenProps) {
  const still = useReducedMotion();
  const drawn = useArrived(!still);

  return (
    <View aria-hidden pointerEvents="none" style={[{ width, height }, style]}>
      <svg width={width} height={height} style={{ display: "block" }}>
        <path
          d={d}
          fill="none"
          stroke={color}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={length}
          style={{
            strokeDashoffset: drawn ? 0 : length,
            ...(still
              ? null
              : {
                  transitionProperty: "stroke-dashoffset",
                  transitionDuration: `${String(duration)}ms`,
                  transitionDelay: `${String(delay)}ms`,
                  transitionTimingFunction: "cubic-bezier(0.65, 0, 0.35, 1)",
                }),
          }}
        />
      </svg>
    </View>
  );
}
