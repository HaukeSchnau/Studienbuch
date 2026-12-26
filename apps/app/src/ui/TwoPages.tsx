import { Frame } from "@stu/ui/Frame";
import { Pages } from "@stu/ui/Pages";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { type Scroller, useHeroTop } from "./HeroScreen.tsx";

export interface TwoPagesProps {
  /** `Pages.usePages`, or "One" while there is no second page. */
  readonly arrangement: Pages.Arrangement;
  /** The phone's page, unchanged. It stays mounted as the window changes, with its place in it. */
  readonly first: ReactNode;
  /** What a tap on the first would have opened, in a `SecondPage`. */
  readonly second: ReactNode;
  /**
   * The student turned to this page, by a finger, the mouse or the keyboard. It is the one to keep once
   * only one fits, as on a phone that closes.
   */
  readonly onTouch: (page: "First" | "Second") => void;
  /** The pages' ground, such as homework's blue. The canvas unless said. */
  readonly ground?: string | undefined;
  /**
   * The second page is a white sheet over the first, whose content runs under its edge. For one on the
   * same ground as the first, where nothing else says that another page begins. Give `SecondPage` the same.
   */
  readonly sheet?: boolean;
}

/** One page, or two at once, each with the frame it stands in (new look, round eight). */
export function TwoPages({
  arrangement,
  first,
  second,
  onTouch,
  ground,
  sheet = false,
}: TwoPagesProps) {
  const frame = Frame.useFrame();
  const halves = arrangement === "One" ? undefined : Pages.split(frame, arrangement);
  const beside = arrangement === "Beside";
  const { color } = Theme.useTheme();
  // `PageFrame` took them off the frame, such as the rail of iPhone Duo.
  const { left, right } = useSafeAreaInsets();

  /** Phones send a touch, browsers a pointer, and the keyboard a focus. */
  const touched = (page: "First" | "Second") => {
    const tell = () => onTouch(page);

    return { onTouchStart: tell, onPointerDown: tell, onFocus: tell };
  };

  return (
    <View
      style={[
        styles.both,
        beside ? styles.beside : null,
        halves === undefined
          ? null
          : { paddingLeft: left, paddingRight: right, backgroundColor: ground ?? color.canvas },
      ]}
    >
      <View
        {...(halves === undefined ? null : touched("First"))}
        style={
          halves === undefined
            ? styles.rest
            : beside
              ? { width: halves.first.width }
              : { height: halves.first.height }
        }
      >
        <Frame.Provider value={halves?.first ?? frame}>{first}</Frame.Provider>
      </View>
      {halves === undefined ? null : (
        <View {...touched("Second")} style={[styles.rest, sheet && !beside ? styles.over : null]}>
          <Frame.Provider value={halves.second}>{second}</Frame.Provider>
        </View>
      )}
    </View>
  );
}

/** How many pages the frame around shows now. Large text keeps it at one. */
export const usePages = () => Pages.arrange(Frame.useFrame(), useLargeText());

/**
 * Gives each view its own place in the first page, whose scroll view shows another one as a phone folds:
 * closing on the second page's view starts it at its top, and unfolding finds the first where it was.
 * Between folds the views share the place, as behind a phone's switch.
 */
export function usePlaces(
  scroller: RefObject<Scroller | null>,
  { view, arrangement }: Pick<TwoPagesProps, "arrangement"> & { readonly view: string },
) {
  const places = useRef(new Map<string, number>());
  const last = useRef({ view, arrangement });

  // Before the browser paints, and before a scroll view whose content changed tells its new place.
  useLayoutEffect(() => {
    const before = last.current;

    last.current = { view, arrangement };

    if (before.arrangement === arrangement || before.view === view) return;

    const left = scroller.current?.place();

    if (left !== undefined) places.current.set(before.view, left);

    scroller.current?.go(places.current.get(view));
  }, [scroller, view, arrangement]);
}

/** The second page's own scroll view. It has no title: the first page has the way back and names both. */
export function SecondPage({
  arrangement,
  ground,
  sheet = false,
  children,
}: Pick<TwoPagesProps, "arrangement" | "ground" | "sheet"> & { readonly children: ReactNode }) {
  const { color, elevation } = Theme.useTheme();
  const { top: statusBar } = useSafeAreaInsets();
  const backgroundColor = sheet ? color.sheet : (ground ?? color.canvas);
  // Beside the first it starts on the line of that page's bar. Below it nothing covers its top.
  const beside = useHeroTop(Tokens.space.lg);
  const top = arrangement === "Beside" ? beside : sheet ? Tokens.space.lg : Tokens.space.md;

  return (
    <View
      style={[
        styles.rest,
        { backgroundColor },
        sheet
          ? [
              styles.sheet,
              arrangement === "Beside" ? styles.sheetBeside : styles.sheetBelow,
              { boxShadow: elevation.float },
            ]
          : null,
      ]}
    >
      {/* A second press on the tab scrolls the first page alone. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingTop: top }]}
      >
        {children}
      </ScrollView>
      {arrangement === "Beside" && Platform.OS !== "web" ? (
        <View style={[styles.statusStrip, { height: statusBar, backgroundColor }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  both: { flex: 1 },
  beside: { flexDirection: "row" },
  // Takes what the first leaves, also where its content is wider or taller.
  rest: { flex: 1, minWidth: 0, minHeight: 0 },
  // By the sheet's corners, so the first page shows in them.
  over: { marginTop: -Tokens.radius.card },
  sheet: { overflow: "hidden" },
  sheetBelow: {
    borderTopLeftRadius: Tokens.radius.card,
    borderTopRightRadius: Tokens.radius.card,
  },
  sheetBeside: {
    borderTopLeftRadius: Tokens.radius.card,
    borderBottomLeftRadius: Tokens.radius.card,
  },
  content: { paddingHorizontal: Tokens.layout.margin, paddingBottom: Tokens.space.xxl },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
