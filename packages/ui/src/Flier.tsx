import type { ReactNode } from "react";
import { StyleSheet } from "react-native";
import Animated from "react-native-reanimated";

import type { Flight } from "./Flight.ts";
import { useFlier, useLanded } from "./useFlier.ts";

export interface FlierProps {
  /** A flight under way. It starts in its place as `Flier` is first drawn. */
  readonly state: Exclude<Flight.State, { readonly at: "home" | "waiting" }>;
  /** How large `children` are drawn, in points. */
  readonly size: number;
  /** How strongly the sticker shows in its place, 1 unless the place holds it back. */
  readonly quiet?: number | undefined;
  readonly onEvent: (event: Flight.Event) => void;
  readonly children: ReactNode;
}

/**
 * The sticker on its flight between a `Perch` and a sheet, over everything on the screen. Its parent
 * covers the window, since it moves by the window's points.
 */
export function Flier(props: FlierProps) {
  const style = useFlier(props);

  return (
    <Animated.View aria-hidden pointerEvents="none" style={[styles.flier, style]}>
      {props.children}
    </Animated.View>
  );
}

export interface LandedProps {
  /** The flight into this sheet. Without one the sticker simply stands. */
  readonly trip: Flight.Trip | undefined;
  readonly state: Flight.State;
  readonly children: ReactNode;
}

/** The same sticker in the sheet, which shows it once `Flier` has landed and until it leaves again. */
export function Landed({ trip, state, children }: LandedProps) {
  return (
    <Animated.View style={useLanded(state.at !== "home" && state.trip === trip)}>
      {children}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  flier: { position: "absolute", left: 0, top: 0, transformOrigin: "0% 0%" },
});
