import { Frame } from "@stu/ui/Frame";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { PointerEvent } from "react-native";
import { ScrollView, StyleSheet, View } from "react-native";

import { hasTouch } from "./has-touch.web.ts";
import type { RisenSheetProps } from "./RisenSheet.tsx";
import { Grabber } from "./SheetBody.tsx";
import { useHeadedMotion } from "./useHeadedMotion.web.ts";

const { size, left, over } = Tokens.layout.sheetHead;

/**
 * RisenSheet.tsx on the web, with the movement `HeadedSheet` has there. A finger pulls it down, and a
 * mouse doesn't, which has the button and the keys.
 */
export function RisenSheet({
  label,
  place,
  tallest,
  replaces,
  leaves,
  onPulled,
  onHeight,
  head,
  close,
  children,
  onClosing,
  ...events
}: RisenSheetProps) {
  const { color, elevation } = Theme.useTheme();
  const { height } = Frame.useFrame();

  const motion = useHeadedMotion(
    {
      ...events,
      onClosing: (from, speed) => {
        onClosing(from, speed);

        if (!leaves) onPulled();
      },
    },
    false,
    { closing: leaves, arrived: replaces },
  );

  const { sheet, looks, follow, grab, scrolls } = motion;

  return (
    <View pointerEvents="box-none" style={styles.page}>
      <View
        ref={sheet}
        role="region"
        aria-label={label}
        onLayout={({ nativeEvent: { layout } }) => {
          onHeight(layout.height);
          motion.onLayout();
        }}
        {...follow}
        onPointerDown={(event: PointerEvent) => {
          if (event.nativeEvent.pointerType !== "mouse") grab.onPointerDown(event);
        }}
        style={[
          styles.sheet,
          { left: place.left, width: place.width, maxHeight: tallest },
          looks.sheet,
        ]}
      >
        <View style={[styles.card, { backgroundColor: color.sheet, boxShadow: elevation.float }]}>
          {hasTouch() ? <Grabber /> : null}
          {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the sheet has no header to scroll under, and its page keeps the tab bar's scrolling. */}
          <ScrollView
            onScroll={motion.onScroll}
            scrollEventThrottle={16}
            {...motion.onSizes}
            // Where all of it fits, a finger anywhere on it moves the sheet.
            style={scrolls ? styles.scrolls : styles.still}
            contentContainerStyle={styles.content}
          >
            <Frame.Provider value={{ width: place.width, height }}>
              {children(close)}
            </Frame.Provider>
          </ScrollView>
        </View>
        <View ref={motion.head} style={styles.head}>
          {head}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // On the way up it is below the page's edge.
  page: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  sheet: { position: "absolute", bottom: 0, paddingTop: over, touchAction: "none" },
  card: {
    flexShrink: 1,
    borderTopLeftRadius: Tokens.radius.card,
    borderTopRightRadius: Tokens.radius.card,
  },
  scrolls: { touchAction: "pan-y" },
  still: { touchAction: "none" },
  content: { padding: Tokens.layout.margin, paddingTop: Tokens.space.xl },
  head: {
    position: "absolute",
    left,
    top: 0,
    width: size,
    height: size,
    pointerEvents: "none",
  },
});
