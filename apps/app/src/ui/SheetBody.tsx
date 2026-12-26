import { SheetClose } from "@stu/ui/SheetClose";
import { SheetHeading, type SheetHeadingProps } from "@stu/ui/SheetHeading";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import type { ReactNode } from "react";
import { ScrollView, StyleSheet, View } from "react-native";

import { useRevealFocused } from "./useRevealFocused.ts";
import { useScrolled } from "./useScrolled.ts";
import type { StandingHeading } from "./useStandingHeading.ts";

/**
 * A fitted sheet inside its frame: its heading, the content, which scrolls when it is taller than the
 * sheet may be, and the footer, which always stands below it.
 */
export function SheetBody({
  heading,
  standing,
  onCross,
  footer,
  children,
  below,
  steady = false,
  onContent,
  onFooter,
}: {
  readonly heading: SheetHeadingProps | undefined;
  readonly standing: StandingHeading;
  /** Closes the sheet from a cross at its top right, where it has no edge a finger pulls it down by. */
  readonly onCross?: (() => void) | undefined;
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
  const reveal = useRevealFocused(steady, !standing.stands);
  const { scrolled, onScroll } = useScrolled();
  // It takes the first focus, which would otherwise be on the word that drops a kept draft.
  const title = useFocusOnMount(standing.settled);

  const head =
    heading === undefined ? null : (
      <View
        collapsable={false}
        onLayout={({ nativeEvent: { layout } }) => {
          reveal.onHeading(layout.height);
          standing.onHeading(layout.height);
        }}
        style={[
          standing.stands ? styles.standing : null,
          onCross === undefined ? null : styles.besideCross,
        ]}
      >
        <SheetHeading {...heading} title={title} />
      </View>
    );

  return (
    <>
      {standing.stands ? head : null}
      {head !== null && standing.stands && scrolled ? <Fade /> : null}
      {onCross === undefined ? null : <SheetClose onPress={onCross} style={styles.cross} />}
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- a sheet has no header or tab bar to scroll under. */}
      <ScrollView
        {...reveal.scroll}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onContentSizeChange={(width, height) => {
          reveal.scroll.onContentSizeChange(width, height);
          onContent?.(height);
        }}
        style={styles.scroll}
        contentContainerStyle={[
          styles.content,
          // Also where the heading scrolls along, so the content's height tells what opened.
          head === null ? null : styles.belowHeading,
        ]}
        keyboardShouldPersistTaps="handled"
        // Off by default on Android, where a drag on scrolled content would then pull the sheet away.
        nestedScrollEnabled
      >
        <View {...reveal.content} collapsable={false}>
          {standing.stands ? null : head}
          {children}
        </View>
      </ScrollView>
      <View
        onLayout={({ nativeEvent: { layout } }) => {
          standing.onFoot(layout.height);
          onFooter?.(layout.height);
        }}
        style={[styles.footer, { paddingBottom: below }]}
      >
        {footer}
      </View>
    </>
  );
}

/** What scrolls fades out under the heading instead of being cut. */
function Fade() {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.edge}>
      <View
        style={[
          styles.fade,
          { backgroundImage: `linear-gradient(to top, ${color.sheet}00, ${color.sheet})` },
        ]}
      />
    </View>
  );
}

/** The bar at a sheet's top that says it can be pulled down. iOS draws its own. */
export function Grabber() {
  const { color } = Theme.useTheme();

  return <View aria-hidden style={[styles.grabber, { backgroundColor: color.hairline }]} />;
}

const styles = StyleSheet.create({
  standing: { paddingHorizontal: Tokens.layout.margin },
  // Where a lesson's sheet has its cross, too. The heading's word ends before it.
  cross: {
    position: "absolute",
    top: Tokens.space.lg,
    right: Tokens.layout.margin - Tokens.space.md,
    zIndex: 1,
  },
  besideCross: { paddingRight: Tokens.layout.margin + Tokens.layout.minTarget },
  scroll: { flexGrow: 0, flexShrink: 1 },
  content: { paddingHorizontal: Tokens.layout.margin },
  edge: { height: 0, zIndex: 1, pointerEvents: "none" },
  fade: { height: Tokens.space.xl },
  belowHeading: { paddingTop: Tokens.space.sm },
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
