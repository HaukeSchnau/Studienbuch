import { createContext, use } from "react";
import { StyleSheet, View } from "react-native";

import { Springs } from "./Springs.ts";
import { Theme } from "./Theme.ts";
import type { RiderProps, TrailProps } from "./Trail.tsx";
import { TrailGround, TrailLine } from "./TrailGround.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";
import { type Riders, standing, useRider, useTrail } from "./useTrail.web.ts";
import { dot, heightsOf, lineAt, slopeAt, standsAt } from "./wave.ts";

declare module "react-native" {
  // React Native for the web's CSS props that this file uses.
  interface ViewStyle {
    // As Expo and the signature form declare it.
    touchAction?: string;
    readonly animationKeyframes?: ReadonlyArray<
      Readonly<Record<string, Readonly<Record<string, string | number>>>>
    >;
    readonly animationDuration?: string;
    readonly animationDelay?: string;
    readonly animationTimingFunction?: string;
    readonly animationFillMode?: "none" | "forwards" | "backwards" | "both";
  }
}

const Marker = createContext<Riders | undefined>(undefined);

/** Trail.tsx on the web, with pointer events and frames of its own, so the web loads no Reanimated. */
export function Trail(props: TrailProps) {
  const {
    snow = false,
    rides,
    swell,
    width,
    height,
    rest,
    ends,
    part,
    bare = false,
    label,
    value,
    children,
  } = props;

  const { color } = Theme.useTheme();
  const { wave, marker, gone, riders, handlers, keys } = useTrail(props);

  return (
    <View ref={wave} style={[styles.wave, { width, height }]} {...(bare ? null : handlers)}>
      <TrailGround swell={swell} width={width} height={height} snow={snow} />
      {bare ? null : (
        <View ref={gone} style={[styles.gone, { width: rest }]}>
          <TrailLine swell={swell} width={width} color={color.heroEdge} />
        </View>
      )}
      {bare ? null : (
        <View
          ref={marker}
          role="slider"
          tabIndex={0}
          aria-label={label}
          aria-valuemin={0}
          aria-valuemax={ends.length - 1}
          aria-valuenow={part}
          aria-valuetext={value}
          {...keys}
          style={[
            styles.marker,
            rides === undefined ? null : styles.over,
            {
              transform: [
                { translateX: rest },
                { translateY: lineAt(rest / width, heightsOf(swell)) },
                { rotate: `${slopeAt(rest, width, heightsOf(swell)).toFixed(2)}deg` },
              ],
            },
          ]}
        >
          {rides === undefined ? (
            <View
              style={[styles.dot, { backgroundColor: color.surface, borderColor: color.heroEdge }]}
            />
          ) : (
            <View style={styles.ride}>{rides}</View>
          )}
        </View>
      )}
      <Marker value={riders}>{children}</Marker>
    </View>
  );
}

const land = Springs.css("land");

/** Something that stands on the trail's line, such as a lesson's sticker. */
export function Rider({ x, crowd, delay, children }: RiderProps) {
  const riders = use(Marker);
  const still = useReducedMotion();
  const ref = useRider(riders, x, crowd);

  return riders === undefined ? null : (
    <View
      ref={ref}
      style={[
        styles.rider,
        {
          ...standsAt(x / riders.width, riders.swell, crowd),
          transform: standing(riders.rest - x, crowd),
        },
      ]}
    >
      <View
        style={
          still
            ? null
            : [
                styles.landing,
                {
                  animationDuration: land.transitionDuration,
                  animationTimingFunction: land.transitionTimingFunction,
                  animationDelay: `${String(delay)}ms`,
                },
              ]
        }
      >
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // Up and down stay with the browser's scrolling.
  wave: { touchAction: "pan-y", userSelect: "none" },
  gone: { position: "absolute", top: 0, left: 0, overflow: "hidden" },
  rider: {
    position: "absolute",
    left: "50%",
    transformOrigin: "50% 100%",
    pointerEvents: "none",
  },
  landing: {
    transformOrigin: "50% 100%",
    animationKeyframes: [{ from: { transform: "scale(0)" }, to: { transform: "scale(1)" } }],
    animationFillMode: "both",
  },
  marker: {
    position: "absolute",
    left: -24,
    top: -24,
    width: 48,
    height: 48,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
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
