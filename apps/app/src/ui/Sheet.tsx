import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Grabber, SheetBody } from "./SheetBody.tsx";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";
import { useWhen } from "./useWhen.ts";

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
  /** Its work is done: a fitted sheet goes, and `onClose` follows. */
  readonly closing?: boolean;
  readonly children: ReactNode;
}

/**
 * The content of a sheet route. On the phones the route is a system sheet (`formSheet`), which
 * draws the frame and closes on a swipe down; `Sheet.web.tsx` draws its own on the web.
 */
export function Sheet({ footer, children, ...sheet }: SheetProps) {
  return footer === undefined ? (
    <Full>{children}</Full>
  ) : (
    <Fitted footer={footer} {...sheet}>
      {children}
    </Fitted>
  );
}

const android = Platform.OS === "android";

function Fitted({ footer, closing = false, onClose, children }: SheetProps) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const keyboard = useKeyboardHeight();
  const { height } = useWindowDimensions();

  useWhen(closing, onClose);

  // Android's keyboard height leaves out the navigation bar, and the system lifts the sheet by both
  // less the bar, for a sheet that ends in as much empty room.
  const bar = android || keyboard === 0 ? insets.bottom : 0;
  const covered = keyboard === 0 ? 0 : keyboard + bar;

  return (
    // The system lifts the sheet by the keyboard's height, so what is left above it is its most.
    <View
      style={{
        backgroundColor: color.sheet,
        maxHeight: height - insets.top - Tokens.space.sm - covered,
      }}
    >
      {/* On iOS the system sheet takes a scroll view that comes first over its whole height, footer and
          all. Something else has to stand before it. */}
      <View collapsable={false} style={styles.top}>
        {android ? <Grabber /> : null}
      </View>
      <SheetBody footer={footer} below={bar + (keyboard === 0 ? Tokens.space.lg : Tokens.space.md)}>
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
          paddingBottom: insets.bottom + Tokens.space.xl + (android ? keyboard : 0),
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
  top: { height: Tokens.space.xl },
  content: {
    paddingTop: Tokens.space.xxl,
    paddingHorizontal: Tokens.layout.cardPadding + Tokens.space.sm,
  },
});
