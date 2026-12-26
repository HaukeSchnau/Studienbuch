import type { Flight } from "@stu/ui/Flight";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetRoom } from "./navigation/SheetRoom.ts";
import { SheetFrame } from "./SheetFrame.tsx";
import { below, useHeadedMotion, useSheetFrame } from "./useHeadedMotion.ts";

export interface HeadedSheetProps {
  /** The sheet's name for screen readers, such as its heading. The system sheet takes the route's. */
  readonly label: string;
  /** Takes the sheet's route away, once its head has left. */
  readonly onClose: () => void;
  /** What stands over the sheet's upper edge at the left, `Tokens.layout.sheetHead` says how large. */
  readonly head: ReactNode;
  /** The sheet begins to show, and lies where its head has its place. */
  readonly onOpening: () => void;
  readonly onLaidOut: (head: Flight.Spot) => void;
  /** It closes, with `head` where a finger let it go and as fast as it moved, in points a second. */
  readonly onClosing: (head?: Flight.Spot, speed?: number) => void;
  /** Whether closing it has to wait for `onClosing`, because its head leaves first. */
  readonly holds: boolean;
  /** Gets the sheet's own way to close, for a button in it. */
  readonly children: (close: () => void) => ReactNode;
}

const { size, left, over } = Tokens.layout.sheetHead;

/**
 * A sheet as tall as its content whose head stands over its upper edge, for a route with
 * `StackOptions`' headed sheet. The system's sheet is see-through there, and this draws its card.
 */
export function HeadedSheet({ head, children, ...sheet }: HeadedSheetProps) {
  const { color } = Theme.useTheme();
  const { height } = useWindowDimensions();
  const { top, bottom } = useSafeAreaInsets();
  const banner = SheetRoom.useTakenByBanner();
  const tallest = (SheetRoom.useHeight() ?? height) - Math.max(top, banner.inset) - Tokens.space.sm;

  const { onLayout, onFrame, onScroll, leave } = useHeadedMotion(sheet, {
    x: left,
    size,
    tallest,
  });

  return (
    <View onLayout={onLayout}>
      {Platform.OS === "android" ? (
        <SafeAreaProvider style={StyleSheet.absoluteFill} pointerEvents="none">
          <Frame onFrame={onFrame} />
        </SafeAreaProvider>
      ) : null}
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the system sheet has no header or tab bar to scroll under. */}
      <ScrollView
        // All of the sheet scrolls, its edge and its head too: iOS tells whether a drag closes the
        // sheet only for one that a scroll view hands over.
        style={[styles.scroll, { maxHeight: tallest + below, marginBottom: -below }]}
        contentContainerStyle={{
          paddingBottom: (Platform.OS === "ios" ? below : bottom) + Tokens.space.lg,
        }}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <View style={[styles.card, { backgroundColor: color.sheet }]} />
        <View style={[styles.grabber, { backgroundColor: color.hairline }]} />
        <View style={styles.headed}>
          <SheetFrame>{children(leave)}</SheetFrame>
        </View>
        <View pointerEvents="none" style={styles.head}>
          {head}
        </View>
      </ScrollView>
    </View>
  );
}

/** Tells where the sheet is before each frame, which only Android's safe area does. */
function Frame({ onFrame }: { readonly onFrame: (top: number, left: number) => void }) {
  useSheetFrame(onFrame);

  return null;
}

const styles = StyleSheet.create({
  // Under the content's end too, for a scroll that goes past it.
  card: {
    position: "absolute",
    top: over,
    right: 0,
    bottom: -400,
    left: 0,
    borderRadius: Tokens.radius.panel,
  },
  // As round as the screen where iOS shows the page below the sheet.
  scroll: {
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
    borderBottomLeftRadius: Platform.OS === "ios" ? 40 : 0,
    borderBottomRightRadius: Platform.OS === "ios" ? 40 : 0,
  },
  grabber: {
    position: "absolute",
    top: over + 8,
    alignSelf: "center",
    width: 40,
    height: 5,
    borderRadius: 3,
  },
  headed: { paddingTop: over + Tokens.space.xl, paddingHorizontal: Tokens.layout.margin },
  head: { position: "absolute", left, top: 0, width: size, height: size },
});
