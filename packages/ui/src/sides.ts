import { StyleSheet } from "react-native";

/** The two sides of `Turn` lie over each other and share the height of the taller one. */
export const sides = StyleSheet.create({
  card: { flexDirection: "row", alignItems: "stretch" },
  side: { width: "100%", flexShrink: 0 },
  back: { marginLeft: "-100%" },
});
