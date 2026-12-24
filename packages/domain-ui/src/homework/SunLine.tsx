import { Drawing } from "@stu/ui/Drawing";
import { Tokens } from "@stu/ui/Tokens";
import type { ComponentRef, ReactNode, Ref } from "react";
import { StyleSheet, View } from "react-native";

import { HomeworkArt } from "./HomeworkArt.ts";

/** The sun beside what the blue says once nothing is open. */
export function SunLine({
  ref,
  children,
}: {
  readonly ref?: Ref<ComponentRef<typeof View>>;
  readonly children: ReactNode;
}) {
  return (
    <View ref={ref} accessibilityLiveRegion="polite" style={styles.line}>
      <Drawing xml={HomeworkArt.sun} size={64} />
      <View style={styles.words}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  line: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.lg,
    paddingHorizontal: Tokens.layout.margin,
  },
  words: { flex: 1, gap: Tokens.space.xxs },
});
