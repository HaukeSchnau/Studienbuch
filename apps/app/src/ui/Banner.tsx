import { MostScale, Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { SafeAreaInsetsContext, useSafeAreaInsets } from "react-native-safe-area-context";

import { SheetRoom } from "./navigation/SheetRoom.ts";
import { NoticeRoom } from "./NoticeRoom.ts";
import { TopStatusBar } from "./TopStatusBar.tsx";
import { useClearTop } from "./useClearTop.ts";
import { useNoticeFrame } from "./useNoticeFrame.ts";

export interface Notice {
  readonly text: string;
  /** The way out, such as a `Link`. */
  readonly action?: ReactNode;
  /** Nothing is wrong and nothing to do: the app only says what it's busy with. */
  readonly quiet?: boolean;
}

/**
 * A notice above the app's screens, `children`, with its way out. It takes the top inset, so the
 * screens start right under it. All of them together leave the screens about two thirds of the window:
 * a long text scrolls above its way out, and a banner inside `children` stacks below this one, or waits
 * until this one is gone (`NoticeRoom`). On Android it steps aside for a sheet that needs its room.
 */
export function Banner({
  notice: given,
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
  const wayOut = useLayout();
  const room = useNoticeFrame();
  const inset = Math.max(taken.inset, top);
  const sheet = SheetRoom.useSheetInFront();

  // Until it is laid out it counts as full, so that none inside shows for a moment.
  const bottom =
    frame.layout === undefined ? NoticeRoom.all(room.height) : taken.height + frame.layout.height;

  // Only Android's sheets stand below the notice. The others lie over it. It goes as the sheet opens,
  // because the system lifts the sheet by the room it finds when the keyboard comes.
  const aside = Platform.OS === "android" && sheet && NoticeRoom.stepsAside(bottom, inset, room);

  const notice =
    given === undefined || aside || NoticeRoom.waits(given.text, room) ? undefined : given;

  const stacked = notice !== undefined && NoticeRoom.isStacked(notice.text, room);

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
            stacked ? styles.stacked : styles.beside,
            { paddingTop: top + Tokens.space.md },
            notice.quiet === true
              ? { ...styles.quiet, backgroundColor: color.surface, borderColor: color.hairline }
              : { backgroundColor: color.warningTint },
          ]}
        >
          <TopStatusBar style="auto" />
          <MostScale value={NoticeRoom.mostScale}>
            {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- it stands above the screens, not under a header or tab bar. */}
            <ScrollView
              // Another notice starts at its first line.
              key={notice.text}
              style={[
                stacked ? styles.above : styles.grow,
                {
                  maxHeight: NoticeRoom.textHeight(
                    notice.text,
                    wayOut.layout?.height ?? Tokens.layout.minTarget,
                    room,
                  ),
                },
              ]}
              // iOS scrolls to the top only where one scroll view asks for it: the page's.
              scrollsToTop={false}
              alwaysBounceVertical={false}
              persistentScrollbar
            >
              <Text variant="subhead">{notice.text}</Text>
            </ScrollView>
            <View onLayout={wayOut.onLayout} style={stacked ? null : styles.side}>
              {notice.action}
            </View>
          </MostScale>
        </View>
      )}
      <SafeAreaInsetsContext.Provider value={notice === undefined ? insets : { ...insets, top: 0 }}>
        <SheetRoom.TakenByBanner
          value={
            notice === undefined
              ? taken
              : {
                  inset,
                  height: bottom,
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
  above: { flexGrow: 0, alignSelf: "stretch" },
  grow: { flex: 1 },
  // Two links go below each other rather than push the text out.
  side: { maxWidth: "60%" },
});
