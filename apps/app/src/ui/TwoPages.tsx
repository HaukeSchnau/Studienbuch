import { Frame } from "@stu/ui/Frame";
import { Pages } from "@stu/ui/Pages";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHeroTop } from "./HeroScreen.tsx";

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
}

/** One page, or two at once, each with the frame it stands in (new look, round eight). */
export function TwoPages({ arrangement, first, second, onTouch }: TwoPagesProps) {
  const frame = Frame.useFrame();
  const halves = arrangement === "One" ? undefined : Pages.split(frame, arrangement);
  const beside = arrangement === "Beside";

  /** Phones send a touch, browsers a pointer, and the keyboard a focus. */
  const touched = (page: "First" | "Second") => {
    const tell = () => onTouch(page);

    return { onTouchStart: tell, onPointerDown: tell, onFocus: tell };
  };

  return (
    <View style={[styles.both, beside ? styles.beside : null]}>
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
        <View {...touched("Second")} style={styles.rest}>
          <Frame.Provider value={halves.second}>{second}</Frame.Provider>
        </View>
      )}
    </View>
  );
}

/** How many pages the frame around shows now. Large text keeps it at one. */
export const usePages = () => Pages.arrange(Frame.useFrame(), useLargeText());

/** The second page's own scroll view. It has no title: the first page has the way back and names both. */
export function SecondPage({
  arrangement,
  children,
}: Pick<TwoPagesProps, "arrangement"> & { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();
  const { top: statusBar } = useSafeAreaInsets();
  // Beside the first it starts on the line of that page's bar. Below it nothing covers its top.
  const beside = useHeroTop(Tokens.space.lg);
  const top = arrangement === "Beside" ? beside : Tokens.space.md;

  return (
    <View style={[styles.rest, { backgroundColor: color.canvas }]}>
      {/* A second press on the tab scrolls the first page alone. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingTop: top }]}
      >
        {children}
      </ScrollView>
      {arrangement === "Beside" && Platform.OS !== "web" ? (
        <View style={[styles.statusStrip, { height: statusBar, backgroundColor: color.canvas }]} />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  both: { flex: 1 },
  beside: { flexDirection: "row" },
  // Takes what the first leaves, also where its content is wider or taller.
  rest: { flex: 1, minWidth: 0, minHeight: 0 },
  content: { paddingHorizontal: Tokens.layout.margin, paddingBottom: Tokens.space.xxl },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
