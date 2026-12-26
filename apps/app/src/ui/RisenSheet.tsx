import { Frame } from "@stu/ui/Frame";
import type { Pages } from "@stu/ui/Pages";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { GestureDetector } from "react-native-gesture-handler";
import Animated from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { HeadedSheetProps } from "./HeadedSheet.tsx";
import { Grabber } from "./SheetBody.tsx";
import { strip, useRise } from "./useRise.ts";

export interface RisenSheetProps extends Omit<HeadedSheetProps, "holds"> {
  /** Where it stands across the page. */
  readonly place: Pages.Across;
  /** How high it gets at most. What is longer scrolls in it. */
  readonly tallest: number;
  /** Another one lay in this place, so it is there at once. */
  readonly replaces: boolean;
  /** It goes down again, and calls `onClose` once it is out of sight. */
  readonly leaves: boolean;
  /** The finger pulled it down, and it is on its way. */
  readonly onPulled: () => void;
  /** How high it stands, with its head. */
  readonly onHeight: (height: number) => void;
  /** Its way to close, for a button in it. */
  readonly close: () => void;
}

const { size, left, over } = Tokens.layout.sheetHead;

/**
 * `HeadedSheet` as a part of a page that has room beside it: it rises from the page's lower edge over a
 * half of it, darkens nothing, and the rest stays in use. A finger pulls it down again. Its parent is
 * the whole page. The phones have no such sheet of their own, so it is drawn here.
 */
export function RisenSheet({
  label,
  place,
  tallest,
  head,
  close,
  children,
  ...sheet
}: RisenSheetProps) {
  const { color, elevation } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  // Only iOS draws its tab bar over the page. Android's page ends above it.
  const below = Platform.OS === "ios" ? insets.bottom : 0;
  const { height } = Frame.useFrame();
  const { ref, pan, window, moves, scrolls, onLayout, onSizes } = useRise(sheet, tallest);

  return (
    <View pointerEvents="box-none" style={styles.page}>
      {/* It keeps its place while the sheet moves in it, so the head's place can be measured. */}
      <View
        ref={ref}
        collapsable={false}
        onLayout={onLayout}
        pointerEvents="box-none"
        style={[styles.place, { left: insets.left + place.left, width: place.width }]}
      >
        <GestureDetector gesture={pan}>
          <Animated.View style={[{ maxHeight: tallest }, moves]} {...window}>
            <View
              role="region"
              aria-label={label}
              style={[styles.card, { backgroundColor: color.sheet, boxShadow: elevation.float }]}
            >
              {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the sheet has no header to scroll under, and its page keeps the tab bar's scrolling. */}
              <ScrollView
                {...onSizes}
                // Where all of it fits, a finger anywhere on it moves the sheet.
                scrollEnabled={scrolls}
                contentContainerStyle={[styles.content, { paddingBottom: below + Tokens.space.lg }]}
              >
                <Frame.Provider value={{ width: place.width, height }}>
                  {children(close)}
                </Frame.Provider>
              </ScrollView>
              {/* Over the scroll view, which would take the finger for itself. */}
              <View collapsable={false} style={styles.strip}>
                <Grabber />
              </View>
            </View>
            <View pointerEvents="none" style={styles.head}>
              {head}
            </View>
          </Animated.View>
        </GestureDetector>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // On the way up it is below the page's edge.
  page: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, overflow: "hidden" },
  place: { position: "absolute", bottom: 0 },
  card: {
    flexShrink: 1,
    marginTop: over,
    borderTopLeftRadius: Tokens.radius.card,
    borderTopRightRadius: Tokens.radius.card,
  },
  content: { padding: Tokens.layout.margin, paddingTop: strip },
  strip: { position: "absolute", top: 0, left: 0, right: 0, height: strip },
  head: { position: "absolute", left, top: 0, width: size, height: size },
});
