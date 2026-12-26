import { PageBar } from "@stu/ui/PageBar";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode, Ref } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type Scroller, useHeroTop, useScroller } from "./HeroScreen.tsx";
import { useTabScroll } from "./navigation/useTabScroll.ts";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useClearTop } from "./useClearTop.ts";

export interface PaperPageProps {
  /** Points the paper is wide at most, as on a tablet. */
  readonly width: number;
  readonly onBack: () => void;
  /** Beside the way back, such as "Offline". */
  readonly status?: ReactNode;
  readonly children: ReactNode;
}

/** A page above a tab that is a sheet of paper, such as an absence's slip: the way back, then the paper. */
export function PaperPage({
  width,
  onBack,
  status,
  scroller,
  children,
}: PaperPageProps & { readonly scroller?: Ref<Scroller> }) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const scroll = useTabScroll();
  const top = useHeroTop(Tokens.space.lg);
  const { page, onScroll } = useScroller(scroller, scroll, Platform.OS === "ios" ? -insets.top : 0);

  return (
    <View ref={page} style={[styles.page, { backgroundColor: color.canvas }]}>
      <TopStatusBar style="auto" />
      <ScrollView
        ref={scroll}
        style={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        // Else iOS takes the page's own top for a place outside it (`Scroller.go`).
        scrollToOverflowEnabled
        contentContainerStyle={[styles.content, { paddingTop: top }]}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <Column width={width} onBack={onBack} status={status}>
          {children}
        </Column>
      </ScrollView>
      {Platform.OS === "web" ? null : (
        <View style={[styles.statusStrip, { height: insets.top, backgroundColor: color.canvas }]} />
      )}
    </View>
  );
}

/**
 * The same page with a field on the paper that people draw on, over the tabs. On the web it scrolls as a
 * whole, so a small or zoomed window reaches all of it. On the phones, which stay upright, it doesn't,
 * because Android's scroll view takes a fast stroke that starts in it before JavaScript can keep it: there
 * only the paper's words may scroll.
 */
export function FieldPage({ width, onBack, status, children }: PaperPageProps) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const top = useClearTop() + Tokens.space.lg;

  const column = (
    <Column width={width} onBack={onBack} status={status}>
      {children}
    </Column>
  );

  return (
    <View style={[styles.page, { backgroundColor: color.canvas, paddingBottom: insets.bottom }]}>
      <TopStatusBar style="auto" />
      {scrollsWhole ? (
        // oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the page has no header or tab bar to scroll under.
        <ScrollView
          style={styles.page}
          contentContainerStyle={[styles.content, { paddingTop: top }]}
        >
          {column}
        </ScrollView>
      ) : (
        <View style={[styles.page, styles.content, { paddingTop: top }]}>{column}</View>
      )}
    </View>
  );
}

/** Whether `FieldPage` scrolls as a whole. */
export const scrollsWhole = Platform.OS === "web";

function Column({ width, onBack, status, children }: PaperPageProps) {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.column, { maxWidth: width + 2 * Tokens.layout.gutter }]}>
      <View style={styles.bar}>
        <PageBar color={color.accent} onBack={onBack} />
        {status}
      </View>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  content: { flexGrow: 1, paddingBottom: Tokens.space.lg },
  column: {
    flexGrow: 1,
    flexShrink: 1,
    width: "100%",
    alignSelf: "center",
    paddingHorizontal: Tokens.layout.gutter,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: Tokens.space.xs,
    marginBottom: Tokens.space.xs,
  },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, pointerEvents: "none" },
});
