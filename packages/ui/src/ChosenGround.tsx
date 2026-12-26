import { StyleSheet, View } from "react-native";

import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

/**
 * Behind a row on the canvas whose page stands beside the list: the green of the side navigation, over the
 * lines above and below the row and past the content's margin.
 */
export function ChosenGround() {
  const { color } = Theme.useTheme();

  return <View style={[styles.ground, { backgroundColor: color.railPill }]} />;
}

const styles = StyleSheet.create({
  ground: {
    position: "absolute",
    // Else it covers the row's focus ring, which a browser draws before what stands in it like this.
    zIndex: -1,
    top: -1,
    bottom: -1,
    left: -Tokens.space.md,
    right: -Tokens.space.md,
    borderRadius: Tokens.radius.lesson,
  },
});
