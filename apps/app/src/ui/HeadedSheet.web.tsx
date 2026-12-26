import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Modal, ScrollView, StyleSheet, View } from "react-native";

import type { HeadedSheetProps } from "./HeadedSheet.tsx";
import { Grabber } from "./SheetBody.tsx";
import { SheetFrame, useDialog } from "./SheetFrame.tsx";
import { useFocusKeptInside } from "./useFocusKeptInside.web.ts";
import { useHeadedMotion } from "./useHeadedMotion.web.ts";

const { size, left, over } = Tokens.layout.sheetHead;

/**
 * HeadedSheet.tsx on the web, which has no system sheet: it rises from below on the spring the phones'
 * have, follows a finger that pulls it down, and closes on Escape and on a click beside it. From the
 * wide breakpoint on it is a dialog in the middle. react-native-web's Modal keeps the focus inside.
 */
export function HeadedSheet({ label, head, children, ...events }: HeadedSheetProps) {
  const { color, elevation } = Theme.useTheme();
  const wide = useDialog();
  const motion = useHeadedMotion(events, wide);
  const { sheet, dim, looks, follow, grab, leave, leaveBeside, scrolls } = motion;

  useFocusKeptInside(sheet);

  return (
    <Modal transparent visible animationType="none" onRequestClose={leave} aria-label={label}>
      <View style={[styles.backdrop, wide ? styles.centred : styles.bottom]}>
        {/* A click beside the sheet closes it. A plain View, as in Sheet.web.tsx. */}
        <View
          ref={dim}
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={leaveBeside}
          style={[StyleSheet.absoluteFill, styles.dim, looks.dim]}
        />
        <View
          ref={sheet}
          onLayout={motion.onLayout}
          {...follow}
          {...(wide ? null : grab)}
          style={[wide ? styles.dialog : styles.sheet, looks.sheet]}
        >
          <View
            style={[
              styles.card,
              wide ? styles.round : null,
              { backgroundColor: color.sheet, boxShadow: elevation.float },
            ]}
          >
            {wide ? null : <Grabber />}
            {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the web's sheet has no native header or tab bar to scroll under. */}
            <ScrollView
              onScroll={motion.onScroll}
              scrollEventThrottle={16}
              onLayout={motion.onSizes.onLayout}
              onContentSizeChange={motion.onSizes.onContentSizeChange}
              // Where all of it fits, a finger anywhere on it moves the sheet.
              style={scrolls ? styles.scrolls : styles.still}
              contentContainerStyle={styles.content}
            >
              <SheetFrame>{children(leave)}</SheetFrame>
            </ScrollView>
          </View>
          <View ref={motion.head} style={styles.head}>
            {head}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  // Not clipped: a browser scrolls what clips to reach the focus, which is in the sheet from the start.
  backdrop: { flex: 1 },
  dim: { backgroundColor: "rgba(15, 28, 22, 0.45)" },
  bottom: { justifyContent: "flex-end" },
  centred: { justifyContent: "center", alignItems: "center", padding: Tokens.space.xl },
  sheet: { maxHeight: "94%", paddingTop: over, touchAction: "none" },
  dialog: {
    width: "100%",
    maxWidth: Tokens.layout.dialogWidth,
    maxHeight: "92%",
    paddingTop: over,
  },
  card: {
    flexShrink: 1,
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
    overflow: "hidden",
  },
  round: { borderRadius: Tokens.radius.card },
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
