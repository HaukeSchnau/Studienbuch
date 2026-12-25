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
  steady = false,
  onContent,
  onFooter,
}: {
  readonly footer: ReactNode;
  readonly children: ReactNode;
  /** The room under the footer. */
  readonly below: number;
  /** `SheetProps.steady`. */
  readonly steady?: boolean | undefined;
  /** How tall the content and the footer are, for a frame that needs to know. */
  readonly onContent?: (height: number) => void;
  readonly onFooter?: (height: number) => void;
}) {
  const reveal = useRevealFocused(steady);

  return (
    <>
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- a sheet has no header or tab bar to scroll under. */}
      <ScrollView
        {...reveal.scroll}
        onContentSizeChange={(width, height) => {
          reveal.scroll.onContentSizeChange(width, height);
          onContent?.(height);
        }}
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        // Off by default on Android, where a drag on scrolled content would then pull the sheet away.
        nestedScrollEnabled
      >
        <View {...reveal.content} collapsable={false}>
          {children}
        </View>
      </ScrollView>
      <View
        onLayout={(event) => onFooter?.(event.nativeEvent.layout.height)}
        style={[styles.footer, { paddingBottom: below }]}
      >
        {footer}
      </View>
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
  content: { paddingHorizontal: Tokens.layout.margin },
  footer: { paddingHorizontal: Tokens.layout.margin, paddingTop: Tokens.space.sm },
  grabber: {
    position: "absolute",
    top: Tokens.space.sm,
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: Tokens.radius.pill,
  },
});
