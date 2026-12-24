/// <reference lib="dom" />
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useEffect, useRef, type ComponentRef } from "react";
import { Modal, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";

import type { SheetProps } from "./Sheet.tsx";

/**
 * Sheet.tsx on the web, which has no system sheet: a bottom sheet on narrow windows and a centred
 * dialog from the wide breakpoint on (m1-screens.md), over the whole dimmed window, tab bar and
 * rail included. react-native-web's Modal makes it a dialog named by `label`, keeps the focus
 * inside and closes on Escape; a click beside it closes it too.
 */
export function Sheet({ label, onClose, children }: SheetProps) {
  const { color, elevation } = Theme.useTheme();
  const wide = useWindowDimensions().width >= Tokens.layout.wideBreakpoint;
  const panel = useFocusKeptInside();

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
            {children}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

/**
 * A ref for the sheet's panel, which takes the focus when the element that had it goes, such as the
 * "Schließen" shown while the lesson is read. Modal only answers a focus that moves, not a lost one.
 */
export function useFocusKeptInside() {
  const ref = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const panel: unknown = ref.current;

    if (!(panel instanceof HTMLElement)) return;

    const observer = new MutationObserver(() => {
      if (document.activeElement !== null && document.activeElement !== document.body) return;

      // Only now, because Modal gives the focus to the first element that takes it on opening.
      panel.tabIndex = -1;
      panel.focus({ preventScroll: true });
    });

    observer.observe(panel, { childList: true, subtree: true });

    return () => observer.disconnect();
  }, []);

  return ref;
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
  dialog: { width: "100%", maxWidth: 560, maxHeight: "90%", borderRadius: Tokens.radius.card },
  content: { padding: Tokens.space.xl },
});
