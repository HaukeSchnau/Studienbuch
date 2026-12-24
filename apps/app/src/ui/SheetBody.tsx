import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { useRevealFocused } from "./useRevealFocused.ts";

/**
 * A fitted sheet inside its frame: the content, which scrolls when it is taller than the sheet may
 * be, and the footer, which always stands below it.
 */
export function SheetBody({
  footer,
  children,
  below,
}: {
  readonly footer: ReactNode;
  readonly children: ReactNode;
  /** The room under the footer: the home indicator, or a little above an open keyboard. */
  readonly below: number;
}) {
  const reveal = useRevealFocused();

  return (
    <>
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- a sheet has no header or tab bar to scroll under. */}
      <ScrollView
        {...reveal.scroll}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
      >
        <View {...reveal.content} collapsable={false}>
          {children}
        </View>
      </ScrollView>
      <View style={[styles.footer, { paddingBottom: below }]}>{footer}</View>
    </>
  );
}

/** The bar at a sheet's top that says it can be pulled down. iOS draws its own. */
export function Grabber() {
  const { color } = Theme.useTheme();

  return <View aria-hidden style={[styles.grabber, { backgroundColor: color.hairline }]} />;
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: Tokens.layout.margin, paddingBottom: Tokens.space.xs },
  footer: { paddingHorizontal: Tokens.layout.margin, paddingTop: Tokens.space.md },
  grabber: {
    position: "absolute",
    top: Tokens.space.sm,
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: Tokens.radius.pill,
  },
});
