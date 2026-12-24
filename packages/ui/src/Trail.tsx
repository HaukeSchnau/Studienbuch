import { createContext, type ReactNode, use } from "react";
import { type AccessibilityActionEvent, StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated, { type SharedValue } from "react-native-reanimated";

import { TrailGround, TrailLine } from "./TrailGround.tsx";
import { Theme } from "./Theme.ts";
import { useRider, useTrail } from "./useTrail.ts";
import { type Crowd, dot, type Swell, standsAt } from "./wave.ts";

export interface TrailProps {
  readonly swell: Swell;
  readonly width: number;
  /** From the wave's top, where the words end, to the bottom of what stands under its line. */
  readonly height: number;
  /** Where the marker rests, in points from the left. */
  readonly rest: number;
  /** The way the marker can go. */
  readonly from: number;
  readonly to: number;
  /** Where each part of the way ends, left to right. */
  readonly ends: ReadonlyArray<number>;
  /** Where the arrow keys and a screen reader's swipes stop. */
  readonly stops: ReadonlyArray<number>;
  /** The finger took the marker, which stands in this part. */
  readonly onTake: (part: number) => void;
  /** The marker came into this part, `undefined` once it returns to where it rests. */
  readonly onPart: (part: number | undefined) => void;
  /** What the marker is called, what it stands at, and which part that is. */
  readonly label: string;
  readonly value: string;
  readonly part: number;
  /** The mouse moves the marker without a press, on a page wide enough to pass over it. */
  readonly hovers?: boolean;
  /** Snow on the ground, with firs. */
  readonly snow?: boolean;
  /** Rides on the line in the dot's place and before what stands there, such as a sled. */
  readonly rides?: ReactNode;
  /** Leaves the marker out, as on a day without lessons. */
  readonly bare?: boolean;
  /** `Rider`s, and what stands under the line. */
  readonly children?: ReactNode;
}

export interface RiderProps {
  /** Where it stands, in points from the left. */
  readonly x: number;
  readonly crowd: Crowd;
  /** Milliseconds before it lands on the wave. */
  readonly delay: number;
  /** Drawn as large as `crowd` says. */
  readonly children: ReactNode;
}

interface Moving {
  readonly at: SharedValue<number>;
  readonly width: number;
  readonly swell: Swell;
}

const Marker = createContext<Moving | undefined>(undefined);

/**
 * A wave to drag along: a marker on its line that follows the finger one to one, wherever on the wave
 * the finger lands, and returns to its place 0.9 s after it lets go. What stands on the line as a
 * `Rider` grows under the marker and makes its neighbours give way. Nothing renders again on the way
 * but for `onPart`. Up and down stay with the scroll view around it.
 */
export function Trail(props: TrailProps) {
  const { snow = false, rides, swell, width, height, bare = false, label, value, children } = props;
  const { color } = Theme.useTheme();
  const { pan, at, marker, gone, adjust } = useTrail(props);

  return (
    <GestureDetector gesture={pan}>
      <View style={{ width, height }}>
        <TrailGround swell={swell} width={width} height={height} snow={snow} />
        {bare ? null : (
          <Animated.View style={[styles.gone, gone]}>
            <TrailLine swell={swell} width={width} color={color.heroEdge} />
          </Animated.View>
        )}
        {bare ? null : (
          <Animated.View
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={label}
            accessibilityValue={{ text: value }}
            accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
            onAccessibilityAction={({ nativeEvent }: AccessibilityActionEvent) =>
              adjust(nativeEvent.actionName === "increment" ? 1 : -1)
            }
            style={[styles.marker, rides === undefined ? null : styles.over, marker]}
          >
            {rides === undefined ? (
              <View
                style={[
                  styles.dot,
                  { backgroundColor: color.surface, borderColor: color.heroEdge },
                ]}
              />
            ) : (
              <View style={styles.ride}>{rides}</View>
            )}
          </Animated.View>
        )}
        <Marker value={{ at, width, swell }}>{children}</Marker>
      </View>
    </GestureDetector>
  );
}

/** Something that stands on the trail's line, such as a lesson's sticker. */
export function Rider({ x, crowd, delay, children }: RiderProps) {
  const moving = use(Marker);

  return moving === undefined ? null : (
    <Riding moving={moving} x={x} crowd={crowd} delay={delay}>
      {children}
    </Riding>
  );
}

function Riding({ moving, x, crowd, delay, children }: RiderProps & { readonly moving: Moving }) {
  const pose = useRider(moving.at, x, crowd, delay);
  const { width, swell } = moving;

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.rider, standsAt(x / width, swell, crowd), pose]}
    >
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  gone: { position: "absolute", top: 0, left: 0, overflow: "hidden" },
  rider: {
    position: "absolute",
    left: "50%",
    transformOrigin: "50% 100%",
  },
  // As large as a finger needs, around the dot.
  marker: {
    position: "absolute",
    left: -24,
    top: -24,
    width: 48,
    height: 48,
    alignItems: "center",
    justifyContent: "center",
  },
  over: { zIndex: 2 },
  // Its foot a little below the line, and the slope turns it around the line itself.
  ride: { position: "absolute", left: 0, right: 0, bottom: 16, alignItems: "center" },
  dot: {
    width: dot.size,
    height: dot.size,
    borderRadius: dot.size / 2,
    borderWidth: dot.edge,
    boxShadow: "0 2px 6px rgba(32, 55, 85, 0.35)",
  },
});
