import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Grabber, SheetBody } from "./SheetBody.tsx";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";

export interface SheetProps {
  /** The sheet's name for screen readers, such as its heading. The system sheet takes the route's. */
  readonly label: string;
  /** What closes it from outside its content, which the system sheet does by its swipe. */
  readonly onClose: () => void;
  /**
   * The new look's sheet (D147): as tall as its content, with this below it, such as "Eintragen",
   * always in view and above the keyboard. Its route is `StackOptions.useSheet`'s `fitted`.
   */
  readonly footer?: ReactNode;
  /** The web's fitted sheet slides out while this is true (`useSheetLeave`). */
  readonly leaving?: boolean;
  readonly children: ReactNode;
}

/**
 * The content of a sheet route. On the phones the route is a system sheet (`formSheet`), which
 * draws the frame and closes on a swipe down; `Sheet.web.tsx` draws its own on the web.
 */
export function Sheet({ footer, children }: SheetProps) {
  return footer === undefined ? (
    <Full>{children}</Full>
  ) : (
    <Fitted footer={footer}>{children}</Fitted>
  );
}

function Fitted({
  footer,
  children,
}: {
  readonly footer: ReactNode;
  readonly children: ReactNode;
}) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { height } = useWindowDimensions();

  return (
    // The system lifts the sheet by the keyboard's height, so what is left above it is its most.
    <View
      style={[
        styles.fitted,
        {
          backgroundColor: color.sheet,
          maxHeight: height - insets.top - Tokens.space.sm - keyboard,
        },
      ]}
    >
      {Platform.OS === "android" ? <Grabber /> : null}
      <SheetBody
        footer={footer}
        below={keyboard > 0 ? Tokens.space.md : insets.bottom + Tokens.space.lg}
      >
        {children}
      </SheetBody>
    </View>
  );
}

function Full({ children }: { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();

  return (
    // oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the system sheet has no header or tab bar to scroll under.
    <ScrollView
      style={{ backgroundColor: color.surface }}
      contentContainerStyle={[
        styles.content,
        {
          paddingBottom:
            insets.bottom + Tokens.space.xl + (Platform.OS === "android" ? keyboard : 0),
        },
      ]}
      // iOS only. Android has no such thing, and KeyboardAvoidingView measures from the sheet's own
      // top, not the screen's, so the keyboard's height is added as room below the content instead.
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  fitted: { paddingTop: Tokens.space.xl },
  content: {
    paddingTop: Tokens.space.xxl,
    paddingHorizontal: Tokens.layout.cardPadding + Tokens.space.sm,
  },
});
