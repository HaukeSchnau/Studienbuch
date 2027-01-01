import type { SheetHeadingProps } from "@stu/ui/SheetHeading";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, useWindowDimensions, View } from "react-native";
import { initialWindowMetrics, useSafeAreaInsets } from "react-native-safe-area-context";

import { isIPad } from "./is-ipad.ts";
import { SheetRoom } from "./navigation/SheetRoom.ts";
import { Grabber, SheetBody } from "./SheetBody.tsx";
import { SheetFrame } from "./SheetFrame.tsx";
import { useClearTop } from "./useClearTop.ts";
import { useKeyboardHeight } from "./useKeyboardHeight.ts";
import { useNaturalHeight } from "./useNaturalHeight.ts";
import { useStandingHeading } from "./useStandingHeading.ts";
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
  /** What a fitted sheet is called. It stands still above its content (`useStandingHeading`). */
  readonly heading?: SheetHeadingProps | undefined;
  /** Its work is done: a fitted sheet goes, and `onClose` follows. */
  readonly closing?: boolean;
  /**
   * A fitted sheet that grows scrolls to its end, where homework's calendar opens. This one grows in the
   * middle, under the finger, and stays where it is.
   */
  readonly steady?: boolean | undefined;
  readonly children: ReactNode;
}

/**
 * The content of a sheet route. On the phones the route is a system sheet (`formSheet`), which
 * draws the frame and closes on a swipe down; `Sheet.web.tsx` draws its own on the web.
 */
export function Sheet({ footer, children, ...sheet }: SheetProps) {
  SheetRoom.useStandsInFront();

  return (
    <SheetFrame>
      {footer === undefined ? (
        <Full>{children}</Full>
      ) : (
        <Fitted footer={footer} {...sheet}>
          {children}
        </Fitted>
      )}
    </SheetFrame>
  );
}

const android = Platform.OS === "android";

const top = Tokens.space.xl;

// The window's own, as the insets inside iOS's tabs count the tab bar, which the sheet covers.
const homeIndicator = initialWindowMetrics?.insets.bottom ?? 0;

/**
 * A height iPadOS shows whole when it floats a sheet in the middle of a window. It cuts off a taller
 * one, and its footer with it, without telling anyone: measured on iPadOS 27, from 640 or 660 points
 * on. A narrow window has the phones' sheet, as wide as itself.
 */
const tallestFloating = 640;

function Fitted({ heading, footer, closing = false, steady, onClose, children }: SheetProps) {
  const { color } = Theme.useTheme();
  const { bottom } = useSafeAreaInsets();
  const banner = SheetRoom.useTakenByBanner();
  const clear = Math.max(useClearTop(), banner.inset);
  const keyboard = useKeyboardHeight();
  // oxlint-disable-next-line studienbuch/no-window-width -- a sheet narrower than the window floats.
  const { height: window, width } = useWindowDimensions();
  const frame = useLayout();
  const floats = isIPad && frame.layout !== undefined && frame.layout.width < width;
  // iOS keeps its sheets off the home indicator by itself, on top of their height.
  const room = SheetRoom.useHeight() ?? window - Tokens.space.sm - homeIndicator;
  const most = Math.min(room - clear, floats ? tallestFloating : Number.POSITIVE_INFINITY);
  // Above the keyboard, whose height on Android leaves out the navigation bar below it. Android lifts
  // a sheet no higher than the top inset below the banner, so both come off.
  const above = window - keyboard - (android ? bottom + banner.height : 0) - clear;
  const standing = useStandingHeading(most - top, above - top);

  const { height, onContent, onFooter } = useNaturalHeight({
    chrome: top + standing.height,
    most,
    keyboard,
  });

  useWhen(closing, onClose);

  return (
    // The system lifts the sheet for the keyboard by what the screen has left above it. So its height
    // stays as it is, its inside makes do with what then shows, and the rest lies behind the keyboard.
    <View
      // Kept as a view of its own, with the bar's room first in it: on iOS the system sheet stretches a
      // scroll view it finds among its children, or first within them, over the footer.
      collapsable={false}
      onLayout={frame.onLayout}
      style={[{ backgroundColor: color.sheet }, height === undefined ? null : { height }]}
    >
      <View style={{ maxHeight: keyboard === 0 ? most : Math.min(most, above) }}>
        <View collapsable={false} style={styles.top}>
          {android ? <Grabber /> : null}
        </View>
        <SheetBody
          heading={heading}
          standing={standing}
          onCross={floats ? onClose : undefined}
          footer={footer}
          below={Tokens.space.lg}
          steady={steady}
          onContent={onContent}
          onFooter={onFooter}
        >
          {children}
        </SheetBody>
      </View>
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
      // Off by default on Android, where a drag on scrolled content would then pull the sheet away.
      nestedScrollEnabled
    >
      {children}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  top: { height: top },
  content: {
    paddingTop: Tokens.space.xxl,
    paddingHorizontal: Tokens.layout.cardPadding + Tokens.space.sm,
  },
});
