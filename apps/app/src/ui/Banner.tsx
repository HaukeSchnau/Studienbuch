import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetRoom } from "./navigation/SheetRoom.ts";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useClearTop } from "./useClearTop.ts";

export interface Notice {
  readonly text: string;
  /** The way out, such as a `Link`. */
  readonly action?: ReactNode;
  /** Nothing is wrong and nothing to do: the app only says what it's busy with. */
  readonly quiet?: boolean;
}

/** About two lines of a phone's width. A longer text gets the full width, its way out below. */
const twoLines = 100;

/**
 * A notice above the app's screens, `children`, with its way out. It takes the top inset, so the
 * screens start right under it, and a banner inside `children` stacks below it.
 */
export function Banner({
  notice,
  children,
}: {
  readonly notice: Notice | undefined;
  readonly children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const top = useClearTop();
  const taken = SheetRoom.useTakenByBanner();
  const frame = useLayout();
  const { color } = Theme.useTheme();

  // One tree either way, so the screens keep their state when the notice comes or goes.
  return (
    <View style={styles.screen}>
      {notice === undefined ? null : (
        // A banner landmark on the web, beside the tabs' nav and main, so its way out is found.
        <View
          role="banner"
          onLayout={frame.onLayout}
          accessibilityLiveRegion="polite"
          style={[
            styles.notice,
            notice.text.length > twoLines ? styles.stacked : styles.beside,
            { paddingTop: top + Tokens.space.md },
            notice.quiet === true
              ? { ...styles.quiet, backgroundColor: color.surface, borderColor: color.hairline }
              : { backgroundColor: color.warningTint },
          ]}
        >
          <TopStatusBar style="auto" />
          <Text variant="subhead" style={notice.text.length > twoLines ? undefined : styles.grow}>
            {notice.text}
          </Text>
          {notice.action}
        </View>
      )}
      <SafeAreaInsetsContext.Provider value={notice === undefined ? insets : { ...insets, top: 0 }}>
        <SheetRoom.TakenByBanner
          value={
            notice === undefined
              ? taken
              : {
                  inset: Math.max(taken.inset, top),
                  height: taken.height + (frame.layout?.height ?? 0),
                }
          }
        >
          {children}
        </SheetRoom.TakenByBanner>
      </SafeAreaInsetsContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  notice: {
    paddingHorizontal: Tokens.space.lg,
    paddingBottom: Tokens.space.md,
  },
  beside: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  stacked: { alignItems: "flex-start", gap: Tokens.space.sm },
  quiet: { borderBottomWidth: StyleSheet.hairlineWidth },
  grow: { flex: 1 },
});
