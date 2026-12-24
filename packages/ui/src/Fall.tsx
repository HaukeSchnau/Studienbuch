import type { ReactNode } from "react";
import Animated from "react-native-reanimated";

export interface FallProps {
  /** How far it falls in `seconds`. */
  readonly height: number;
  readonly seconds: number;
  /** Off while nobody sees it: it then stops where it is. */
  readonly runs: boolean;
  /** Placed absolutely from the parent's top left corner: what is to come lies above it. */
  readonly children: ReactNode;
}

/** An hour, because nothing falls that long: whoever draws it takes it away once it has passed. */
const longest = 3600;

/**
 * Falls steadily, such as a layer of snow. It is one transform on one view, so the phone's renderer
 * moves it alone, and children that come later fall with the rest. Leave it out with reduced motion.
 */
export function Fall({ height, seconds, runs, children }: FallProps) {
  return (
    <Animated.View
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        animationName: {
          from: { transform: [{ translateY: 0 }] },
          to: { transform: [{ translateY: (height * longest) / seconds }] },
        },
        animationDuration: longest * 1000,
        animationTimingFunction: "linear",
        animationPlayState: runs ? "running" : "paused",
      }}
    >
      {children}
    </Animated.View>
  );
}
