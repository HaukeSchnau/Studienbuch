import { Frame } from "@stu/ui/Frame";
import { PageBar } from "@stu/ui/PageBar";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode, Ref } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type Scroller, useScroller } from "./HeroScreen.tsx";
import { columnEdge } from "./menu-line.ts";
import { MenuLine } from "./MenuLine.tsx";
import { useTabScroll } from "./navigation/useTabScroll.ts";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useClearTop } from "./useClearTop.ts";
import { useHeroTop } from "./useHeroTop.ts";
import { useKeptTop } from "./useKeptTop.ts";
import { useMenuLine } from "./useMenuLine.ts";

export interface PaperPageProps {
  /** Points the paper is wide at most, as on a tablet. */
  readonly width: number;
  readonly onBack: () => void;
  /** Beside the way back, such as "Offline". */
  readonly status?: ReactNode;
  readonly children: ReactNode;
}

/**
 * A page above a tab that is a sheet of paper, such as an absence's slip: the way back, then the paper. On
 * an iPad the way back stands beside the system's menu, as on every page of `HeroScreen`.
 */
export function PaperPage({
  width,
  onBack,
  status,
  scroller,
  children,
}: PaperPageProps & { readonly scroller?: Ref<Scroller> }) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const scroll = useTabScroll(insets.top);
  const top = useHeroTop(Tokens.space.lg);
  const line = useMenuLine();
  const room = Frame.useFrame();

  const kept = useKeptTop({
    top: insets.top,
    go: (y) => scroll.current?.scrollTo({ y, animated: false }),
  });

  const { page, onScroll } = useScroller(scroller, scroll, {
    top: Platform.OS === "ios" ? -insets.top : 0,
    onJump: kept.onJump,
  });

  return (
    <View ref={page} style={[styles.page, { backgroundColor: color.canvas }]}>
      <TopStatusBar style="auto" />
      <ScrollView
        ref={scroll}
        style={styles.page}
        contentInsetAdjustmentBehavior="automatic"
        // Else iOS takes the page's own top for a place outside it (`Scroller.go`, `useKeptTop`).
        scrollToOverflowEnabled
        // iPadOS takes a tap on the way back beside its menu for one on the status bar (`HeroScreen`).
        scrollsToTop={line === undefined}
        contentContainerStyle={[styles.content, { paddingTop: line === undefined ? top : 0 }]}
        onScrollBeginDrag={kept.onScrollBeginDrag}
        onScroll={(event) => {
          kept.onScroll(event);
          onScroll(event);
        }}
        scrollEventThrottle={16}
      >
        <Column
          width={width}
          bar={line === undefined ? <Bar onBack={onBack} status={status} /> : null}
        >
          {children}
        </Column>
      </ScrollView>
      <StatusStrip />
      {line === undefined ? null : (
        <MenuLine
          line={line}
          edge={columnEdge(room.width, width + 2 * Tokens.layout.margin)}
          onBack={onBack}
          right={status}
        />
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
export function FieldPage({
  width,
  onBack,
  status,
  scrolls = scrollsWhole,
  children,
}: PaperPageProps & {
  /** Set where nobody draws, so that large text is reached to its end on the phones too. */
  readonly scrolls?: boolean;
}) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const top = useClearTop() + Tokens.space.lg;

  const column = (
    <Column width={width} bar={<Bar onBack={onBack} status={status} />}>
      {children}
    </Column>
  );

  return (
    <View style={[styles.page, { backgroundColor: color.canvas, paddingBottom: insets.bottom }]}>
      <TopStatusBar style="auto" />
      {scrolls ? (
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
      <StatusStrip />
    </View>
  );
}

/** Keeps the words that scroll by from running under the phone's clock. */
function StatusStrip() {
  const { color } = Theme.useTheme();
  const { top } = useSafeAreaInsets();

  return Platform.OS === "web" ? null : (
    <View style={[styles.statusStrip, { height: top, backgroundColor: color.canvas }]} />
  );
}

/** Whether `FieldPage` scrolls as a whole while it has a field. */
export const scrollsWhole = Platform.OS === "web";

function Column({
  width,
  bar,
  children,
}: Pick<PaperPageProps, "width" | "children"> & {
  /** The way back above the paper, `null` where it stands elsewhere. */
  readonly bar: ReactNode;
}) {
  return (
    <View style={[styles.column, { maxWidth: width + 2 * Tokens.layout.gutter }]}>
      {bar}
      {children}
    </View>
  );
}

function Bar({ onBack, status }: Pick<PaperPageProps, "onBack" | "status">) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.bar}>
      <PageBar color={color.accent} onBack={onBack} />
      {status}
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
