/// <reference lib="dom" />
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useRef, type ComponentRef } from "react";
import { Modal, ScrollView, StyleSheet, View } from "react-native";

import { FittedSheet } from "./FittedSheet.web.tsx";
import type { SheetProps } from "./Sheet.tsx";
import { SheetFrame, useDialog } from "./SheetFrame.tsx";
import { useFocusKeptInside } from "./useFocusKeptInside.web.ts";

/**
 * Sheet.tsx on the web, which has no system sheet: a bottom sheet on narrow windows and a centred
 * dialog from the wide breakpoint on (m1-screens.md), over the whole dimmed window, tab bar and
 * rail included. react-native-web's Modal makes it a dialog named by `label`, keeps the focus
 * inside and closes on Escape; a click beside it closes it too.
 */
export function Sheet(sheet: SheetProps) {
  return sheet.footer === undefined ? <Full {...sheet} /> : <FittedSheet {...sheet} />;
}

function Full({ label, onClose, children }: SheetProps) {
  const { color, elevation } = Theme.useTheme();
  const wide = useDialog();
  const panel = useRef<ComponentRef<typeof View>>(null);

  useFocusKeptInside(panel);

  return (
    <Modal transparent visible animationType="fade" onRequestClose={onClose} aria-label={label}>
      <View style={[styles.backdrop, wide ? styles.centred : styles.bottom]}>
        {/* A click beside the sheet closes it. A plain View, as in useConfirm.web.tsx: the
            modal's focus trap moves to anything with a tabindex, which every Pressable gets. */}
        <View
          aria-hidden
          onStartShouldSetResponder={() => true}
          onResponderRelease={onClose}
          style={StyleSheet.absoluteFill}
        />
        <View
          ref={panel}
          style={[
            wide ? styles.dialog : styles.sheet,
            { backgroundColor: color.surface, boxShadow: elevation.float },
          ]}
        >
          {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the web's sheet has no native header or tab bar to scroll under. */}
          <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            <SheetFrame>{children}</SheetFrame>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(15, 28, 22, 0.45)" },
  bottom: { justifyContent: "flex-end" },
  centred: { justifyContent: "center", alignItems: "center", padding: Tokens.space.xl },
  sheet: {
    maxHeight: "92%",
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
  },
  dialog: {
    width: "100%",
    maxWidth: Tokens.layout.dialogWidth,
    maxHeight: "90%",
    borderRadius: Tokens.radius.card,
  },
  content: { padding: Tokens.space.xl },
});
