import { Frame } from "@stu/ui/Frame";
import { Pages } from "@stu/ui/Pages";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { type ReactNode, type RefObject, useLayoutEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Scroller } from "./HeroScreen.tsx";
import { MenuLine } from "./MenuLine.tsx";
import { CornerTaken, useMenuLine } from "./useMenuLine.ts";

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
   * The second page is a white sheet, and below the first one its content runs under the sheet's edge. For
   * pages on the same ground, where nothing else says that another begins. Give `SecondPage` the same.
   */
  readonly sheet?: boolean;
  /** The second page takes the first one's place too, on any window (`OnSecondPage.useWhole`). */
  readonly whole?: boolean;
  /**
   * The first page's one thing to do, at the right of iPadOS's menu, where the second page lies. The
   * first page has it too, and shows it itself everywhere else.
   */
  readonly corner?: ReactNode;
}

/** One page, or two at once, each with the frame it stands in (new look, round eight). */
export function TwoPages({
  arrangement,
  first,
  second,
  onTouch,
  ground,
  sheet = false,
  whole = false,
  corner,
}: TwoPagesProps) {
  const frame = Frame.useFrame();
  const halves = arrangement === "One" ? undefined : Pages.split(frame, arrangement);
  const beside = arrangement === "Beside";
  const { color } = Theme.useTheme();
  // `PageFrame` took them off the frame, such as the rail of iPhone Duo.
  const { left, right } = useSafeAreaInsets();
  const line = useMenuLine();
  const cornered = beside && !whole && corner !== undefined && line !== undefined;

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
          whole
            ? styles.away
            : halves === undefined
              ? styles.rest
              : beside
                ? { width: halves.first.width }
                : { height: halves.first.height }
        }
      >
        <Frame.Provider value={halves?.first ?? frame}>
          <CornerTaken value={cornered}>{first}</CornerTaken>
        </Frame.Provider>
      </View>
      {halves === undefined && !whole ? null : (
        <View
          {...touched("Second")}
          style={[styles.rest, sheet && !beside && !whole ? styles.over : null]}
        >
          <Frame.Provider value={whole ? frame : (halves?.second ?? frame)}>
            {second}
          </Frame.Provider>
        </View>
      )}
      {cornered ? <MenuLine line={line} right={corner} /> : null}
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

const styles = StyleSheet.create({
  both: { flex: 1 },
  beside: { flexDirection: "row" },
  // Takes what the first leaves, also where its content is wider or taller.
  rest: { flex: 1, minWidth: 0, minHeight: 0 },
  away: { display: "none" },
  // By the sheet's corners, so the first page shows in them.
  over: { marginTop: -Tokens.radius.card },
});
