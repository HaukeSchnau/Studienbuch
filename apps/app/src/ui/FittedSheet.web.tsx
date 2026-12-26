import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Modal, StyleSheet, View } from "react-native";

import type { SheetProps } from "./Sheet.tsx";
import { Grabber, SheetBody } from "./SheetBody.tsx";
import { SheetFrame, useDialog } from "./SheetFrame.tsx";
import { useFocusKeptInside } from "./useFocusKeptInside.web.ts";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";
import { useSheetMotion } from "./useSheetMotion.web.ts";
import { useStandingHeading } from "./useStandingHeading.ts";
import { useWindowHeight } from "./useWindowHeight.ts";

/**
 * The new look's sheet on the web (`Sheet` with a `footer`): it springs up from the window's bottom, and
 * the finger pulls it down by its top. A wide window shows it in the middle, where it fades.
 */
export function FittedSheet({
  label,
  onClose,
  heading,
  footer,
  closing = false,
  steady,
  children,
}: SheetProps) {
  const { color, elevation } = Theme.useTheme();
  const wide = useDialog();
  const keyboard = useKeyboardHeight();
  const motion = useSheetMotion({ closing, dialog: wide, onClose });
  const { sheet, dim, looks, follow, grab, leave, leaveBeside } = motion;

  const window = useWindowHeight();
  const most = tallest[wide ? "dialog" : "sheet"];
  const standing = useStandingHeading(window * most, (window - keyboard) * most - Tokens.space.xl);

  useFocusKeptInside(sheet);

  return (
    <Modal transparent visible animationType="none" onRequestClose={leave} aria-label={label}>
      <View
        style={[
          styles.window,
          wide ? styles.centred : styles.bottom,
          keyboard > 0 ? { paddingBottom: keyboard } : null,
        ]}
      >
        {/* A click beside the sheet closes it. A plain View, as in useConfirm.web.tsx: the
            modal's focus trap moves to anything with a tabindex, which every Pressable gets. */}
        <View
          ref={dim}
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={leaveBeside}
          style={[StyleSheet.absoluteFill, styles.dim, looks.dim]}
        />
        <View
          ref={sheet}
          {...follow}
          style={[
            wide ? styles.dialog : styles.sheet,
            { backgroundColor: color.sheet, boxShadow: elevation.float },
            looks.sheet,
          ]}
        >
          {wide ? null : (
            <>
              <Grabber />
              <View {...grab} style={styles.handle} />
            </>
          )}
          <SheetFrame>
            <SheetBody
              heading={heading}
              standing={standing}
              onCross={wide ? leave : undefined}
              footer={footer}
              below={keyboard > 0 ? Tokens.space.md : Tokens.layout.margin}
              steady={steady}
            >
              {children}
            </SheetBody>
          </SheetFrame>
        </View>
      </View>
    </Modal>
  );
}

/** How much of the window a sheet takes at most. */
const tallest = { sheet: 0.96, dialog: 0.9 };

const styles = StyleSheet.create({
  window: { flex: 1, overflow: "hidden" },
  bottom: { justifyContent: "flex-end" },
  centred: { justifyContent: "center", alignItems: "center", padding: Tokens.space.xl },
  dim: { backgroundColor: "rgba(15, 28, 22, 0.45)" },
  sheet: {
    maxHeight: `${tallest.sheet * 100}%`,
    paddingTop: Tokens.space.xl,
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
  },
  dialog: {
    width: "100%",
    maxWidth: Tokens.layout.dialogWidth,
    maxHeight: `${tallest.dialog * 100}%`,
    paddingTop: Tokens.space.lg,
    borderRadius: Tokens.radius.card,
  },
  // The strip with the bar, and a little above the edge for a thumb. It ends where the content starts,
  // which scrolls and takes its own presses.
  handle: {
    position: "absolute",
    top: -Tokens.space.lg,
    left: 0,
    right: 0,
    height: Tokens.space.lg + Tokens.space.xl,
    touchAction: "none",
    // A selection begun here would be what the browser drags the next time.
    userSelect: "none",
    cursor: "pointer",
  },
});
