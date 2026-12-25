import { StyleSheet, View } from "react-native";

import { Theme } from "./Theme.ts";

/** Most of the hero's green again behind words on it, so what falls there is only a hint. */
export function Veil() {
  const { color } = Theme.useTheme();

  return <View aria-hidden style={[styles.veil, { backgroundColor: color.hero }]} />;
}

const styles = StyleSheet.create({
  veil: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, opacity: 0.82 },
});
