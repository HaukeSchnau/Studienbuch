import { StampMark } from "@stu/ui/StampMark";
import { StyleSheet, View } from "react-native";

/**
 * A place for a word stamped onto a paper once something on it checked out. A new word comes down
 * again. The place keeps its height without one, so nothing moves as the stamp lands, and it stays
 * mounted, so a screen reader hears each word.
 */
export function Stamp({ children }: { readonly children: string | undefined }) {
  return (
    <View accessibilityLiveRegion="polite" style={styles.place}>
      {children === undefined ? null : <StampMark key={children}>{children}</StampMark>}
    </View>
  );
}

const styles = StyleSheet.create({
  // Beside nothing, because a stamp over words hides them. Tall enough for one that lies askew.
  place: { minHeight: 48, alignItems: "flex-end", justifyContent: "center" },
});
