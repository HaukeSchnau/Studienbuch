import { StyleSheet, View } from "react-native";

import type { FlierProps, LandedProps } from "./Flier.tsx";
import { useFlier } from "./useFlier.web.ts";

/** Flier.tsx on the web, with animations of the browser's own, so the web loads no Reanimated. */
export function Flier(props: FlierProps) {
  const ref = useFlier(props);

  return (
    <View
      ref={ref}
      aria-hidden
      style={[styles.flier, props.state.at === "sheet" ? styles.hidden : null]}
    >
      {props.children}
    </View>
  );
}

/** Landed in Flier.tsx: on the web both stickers change with the same state, so in one frame. */
export function Landed({ trip, state, children }: LandedProps) {
  const inAir = state.at !== "home" && state.at !== "sheet" && state.trip === trip;

  return <View style={inAir ? styles.hidden : null}>{children}</View>;
}

const styles = StyleSheet.create({
  flier: { position: "absolute", left: 0, top: 0, transformOrigin: "0% 0%", pointerEvents: "none" },
  hidden: { opacity: 0 },
});
