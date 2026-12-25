import { Springs } from "@stu/ui/Springs";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useArrived } from "@stu/ui/useArrived";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { Modal, StyleSheet, useWindowDimensions, View } from "react-native";

import type { SheetProps } from "./Sheet.tsx";
import { Grabber, SheetBody } from "./SheetBody.tsx";
import { useFocusKeptInside } from "./useFocusKeptInside.web.ts";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";
import { useSheetMotion } from "./useSheetMotion.web.ts";

/**
 * The new look's sheet on the web (`Sheet` with a `footer`): it springs up from the window's bottom, and
 * the finger pulls it down by its top. A wide window shows it in the middle, where it fades.
 */
export function FittedSheet({
  label,
  onClose,
  footer,
  closing = false,
  steady,
  children,
}: SheetProps) {
  const { color, elevation } = Theme.useTheme();
  const wide = useWindowDimensions().width >= Tokens.layout.wideBreakpoint;
  const keyboard = useKeyboardHeight();
  const still = useReducedMotion();
  const up = useArrived(true);
  const { sheet, dim, follow, grab, leave } = useSheetMotion({ closing, dialog: wide, onClose });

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
          onResponderRelease={leave}
          style={[
            StyleSheet.absoluteFill,
            styles.dim,
            still ? null : styles.fades,
            up ? null : styles.faded,
          ]}
        />
        <View
          ref={sheet}
          {...follow}
          style={[
            wide ? styles.dialog : styles.sheet,
            { backgroundColor: color.sheet, boxShadow: elevation.float },
            still ? null : wide ? styles.fades : styles.rises,
            up ? null : wide ? styles.faded : styles.sunk,
          ]}
        >
          {wide ? null : (
            <>
              <Grabber />
              <View {...grab} style={styles.handle} />
            </>
          )}
          <SheetBody
            footer={footer}
            below={keyboard > 0 ? Tokens.space.md : Tokens.layout.margin}
            steady={steady}
          >
            {children}
          </SheetBody>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  window: { flex: 1, overflow: "hidden" },
  bottom: { justifyContent: "flex-end" },
  centred: { justifyContent: "center", alignItems: "center", padding: Tokens.space.xl },
  dim: { backgroundColor: "rgba(15, 28, 22, 0.45)" },
  sheet: {
    maxHeight: "96%",
    paddingTop: Tokens.space.xl,
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
  },
  dialog: {
    width: "100%",
    maxWidth: 560,
    maxHeight: "90%",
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
  rises: { transitionProperty: "transform", ...Springs.css("sheetOpen") },
  sunk: { transform: [{ translateY: "110%" }] },
  fades: { transitionProperty: "opacity", transitionDuration: "200ms" },
  faded: { opacity: 0 },
});
