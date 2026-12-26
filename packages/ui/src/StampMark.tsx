import type { ComponentRef, Ref } from "react";
import { StyleSheet, View } from "react-native";

import { Arrive } from "./Arrive.tsx";
import { Text } from "./Text.tsx";
import { Theme } from "./Theme.ts";
import { Tokens } from "./Tokens.ts";

/** Milliseconds a stamp falls. It touches the paper after 60 % of them. */
export const falls = 260;

/** The green stamp that lands on a paper, with a word. A new `key` stamps it again. */
export function StampMark({
  ref,
  children,
}: {
  readonly ref?: Ref<ComponentRef<typeof View>>;
  readonly children: string;
}) {
  const { color } = Theme.useTheme();

  return (
    <Arrive from="stamp" duration={falls}>
      <View ref={ref} style={[styles.stamp, { borderColor: color.paperAccent }]}>
        <Text variant="headline" weight="black" style={{ color: color.paperAccent }}>
          {children}
        </Text>
      </View>
    </Arrive>
  );
}

const styles = StyleSheet.create({
  stamp: {
    paddingHorizontal: Tokens.space.md,
    paddingVertical: Tokens.space.xs,
    borderWidth: 3,
    borderRadius: Tokens.radius.cell,
    backgroundColor: "rgba(255, 255, 255, 0.86)",
    transform: [{ rotate: "-9deg" }],
  },
});
