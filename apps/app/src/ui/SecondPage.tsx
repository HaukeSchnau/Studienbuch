import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { HeroScreenProps } from "./HeroScreen.tsx";
import { isIPad } from "./is-ipad.ts";
import type { TwoPagesProps } from "./TwoPages.tsx";
import { useClearTop } from "./useClearTop.ts";
import { useHeroTop } from "./useHeroTop.ts";
import { useMenuLine } from "./useMenuLine.ts";

export interface SecondPageProps
  extends
    Pick<TwoPagesProps, "arrangement" | "ground" | "sheet">,
    Pick<HeroScreenProps, "refresh" | "field"> {
  /** Stays above the sheet on the page's own ground, for what belongs to the list, such as Noten's scale. */
  readonly above?: ReactNode;
  readonly children: ReactNode;
}

/** The second page's own scroll view. It has no title: the first page has the way back and names both. */
export function SecondPage({
  arrangement,
  ground,
  sheet = false,
  refresh,
  field = false,
  above,
  children,
}: SecondPageProps) {
  const { color, elevation } = Theme.useTheme();
  const { top: statusBar } = useSafeAreaInsets();
  const line = useMenuLine();
  const backgroundColor = sheet ? color.sheet : (ground ?? color.canvas);
  // Beside the first it starts on the line of that page's bar. Below it nothing covers its top.
  const beside = useHeroTop(Tokens.space.lg);
  // It doesn't scroll, so iOS leaves no room for the bars over it.
  const aboveTop = useClearTop() + Tokens.space.lg;
  const covered = arrangement === "Beside" && above === undefined;
  const top = covered ? beside : sheet ? Tokens.space.lg : Tokens.space.md;

  const page = (
    <View
      style={[
        styles.page,
        { backgroundColor },
        sheet
          ? [
              styles.sheet,
              arrangement === "Beside" ? styles.sheetBeside : styles.sheetBelow,
              { boxShadow: elevation.float },
            ]
          : null,
      ]}
    >
      {/* A second press on the tab scrolls the first page alone. */}
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={[styles.content, { paddingTop: top }]}
        // Both as HeroScreen has them, the first for a page with a form.
        automaticallyAdjustKeyboardInsets={field || !isIPad}
        scrollsToTop={line === undefined}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          refresh === undefined || Platform.OS === "web" ? undefined : (
            <RefreshControl
              refreshing={refresh.refreshing}
              onRefresh={refresh.onRefresh}
              tintColor={color.accent}
              colors={[color.accent]}
              progressBackgroundColor={color.surface}
            />
          )
        }
      >
        {children}
      </ScrollView>
      {covered && Platform.OS !== "web" ? (
        <View style={[styles.statusStrip, { height: statusBar, backgroundColor }]} />
      ) : null}
    </View>
  );

  return above === undefined ? (
    page
  ) : (
    <View style={styles.page}>
      <View style={[styles.above, { paddingTop: aboveTop }]}>{above}</View>
      {page}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, minWidth: 0, minHeight: 0 },
  content: { paddingHorizontal: Tokens.layout.margin, paddingBottom: Tokens.space.xxl },
  sheet: { overflow: "hidden" },
  sheetBelow: {
    borderTopLeftRadius: Tokens.radius.card,
    borderTopRightRadius: Tokens.radius.card,
  },
  // Its lower edge is the window's, where a round corner would end it by chance.
  sheetBeside: { borderTopLeftRadius: Tokens.radius.card },
  above: { paddingHorizontal: Tokens.layout.margin, paddingBottom: Tokens.space.lg },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
