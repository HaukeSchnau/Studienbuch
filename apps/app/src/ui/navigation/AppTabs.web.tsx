import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import { Image, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import { Text } from "@stu/ui/Text";

import appIcon from "../../../assets/icon.png";

// The web has no system tab bar, so it gets ours, from the same tokens: a bottom bar with Android's
// pill indicator on phones, a side rail with the app icon from the wide breakpoint on
// (design-language.md, section 3). Each tab is a link to its screen inside a nav landmark, and the
// screen sits in the main landmark, as on a website.

// Each tab's glyph on a 24-point grid, outlined and filled when selected, as the phones' symbols are.
const glyphs = {
  house: "M4 10.4 12 4l8 6.4V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z",
  calendar:
    "M5 5.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM4 10h16M8.5 3.5v4M15.5 3.5v4",
  person: "M12 3.5a4 4 0 1 1 0 8a4 4 0 0 1 0-8zM4.5 20c.8-3.8 3.7-6.5 7.5-6.5s6.7 2.7 7.5 6.5z",
  medal: "M12 3a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11zM9 13.2 7.8 21 12 18.6 16.2 21 15 13.2",
};

export function AppTabs() {
  const { color, elevation } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= Tokens.layout.wideBreakpoint;
  // At large text, as on Android, the bar shows the glyphs alone; each link keeps its name.
  const labelled = !useLargeText();

  const list = (
    <TabList
      role="navigation"
      style={[
        wide ? styles.rail : styles.bar,
        {
          backgroundColor: color.surface,
          borderColor: color.hairline,
          paddingBottom: wide ? 0 : insets.bottom,
        },
      ]}
    >
      {wide ? (
        <Image
          source={appIcon}
          accessibilityLabel="Studienbuch"
          style={[styles.icon, { boxShadow: elevation.card }]}
        />
      ) : null}
      <TabTrigger name="(uebersicht)" href="/" asChild>
        <TabItem label="Übersicht" glyph={glyphs.house} wide={wide} labelled={labelled} />
      </TabTrigger>
      <TabTrigger name="(woche)" href="/woche" asChild>
        <TabItem label="Meine Woche" glyph={glyphs.calendar} wide={wide} labelled={labelled} />
      </TabTrigger>
      <TabTrigger name="(noten)" href="/noten" asChild>
        <TabItem label="Noten" glyph={glyphs.medal} wide={wide} labelled={labelled} />
      </TabTrigger>
      <TabTrigger name="(profil)" href="/profil" asChild>
        <TabItem label="Profil" glyph={glyphs.person} wide={wide} labelled={labelled} />
      </TabTrigger>
    </TabList>
  );

  return (
    <Tabs style={[styles.tabs, { flexDirection: wide ? "row" : "column" }]}>
      {wide ? list : null}
      <View role="main" style={styles.screen}>
        <TabSlot />
      </View>
      {wide ? null : list}
    </Tabs>
  );
}

function TabItem({
  label,
  glyph,
  wide,
  labelled,
  isFocused = false,
  ...props
}: Omit<TabTriggerSlotProps, "ref"> & {
  readonly label: string;
  readonly glyph: string;
  readonly wide: boolean;
  readonly labelled: boolean;
}) {
  const { color } = Theme.useTheme();
  const tint = isFocused ? color.accent : color.inkSoft;

  return (
    <Pressable
      {...props}
      role="link"
      aria-label={label}
      aria-current={isFocused ? "page" : undefined}
      style={[styles.item, wide ? null : styles.barItem]}
    >
      <View
        style={[
          styles.indicator,
          { backgroundColor: isFocused ? color.accentTint : "transparent" },
        ]}
      >
        <Svg width={24} height={24} viewBox="0 0 24 24">
          <Path
            d={glyph}
            fill={isFocused ? tint : "none"}
            stroke={tint}
            strokeWidth={2}
            strokeLinejoin="round"
          />
        </Svg>
      </View>
      {labelled ? (
        <Text variant="footnote" style={{ color: tint }}>
          {label}
        </Text>
      ) : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  tabs: { flex: 1 },
  screen: { flex: 1 },
  bar: {
    flexDirection: "row",
    justifyContent: "center",
    borderTopWidth: 1,
    paddingTop: Tokens.space.sm,
  },
  rail: {
    width: 96,
    flexDirection: "column",
    // TabList spreads its items by default.
    justifyContent: "flex-start",
    alignItems: "center",
    gap: Tokens.space.md,
    borderRightWidth: 1,
    paddingTop: Tokens.space.xl,
  },
  icon: {
    width: 48,
    height: 48,
    borderRadius: Tokens.radius.cell + 2,
    marginBottom: Tokens.space.md,
  },
  item: {
    minWidth: 96,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    gap: Tokens.space.xs,
    paddingBottom: Tokens.space.sm,
    cursor: "pointer",
  },
  // The phone bar shares its width between the tabs, as Android's navigation bar does, so four fit
  // a 320-point phone.
  barItem: { flex: 1, minWidth: 0, maxWidth: 168 },
  indicator: {
    width: 64,
    height: 32,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
});
