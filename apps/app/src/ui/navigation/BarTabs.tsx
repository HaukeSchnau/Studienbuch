import { Glide } from "@stu/ui/Glide";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { useLayout } from "@stu/ui/useLayout";
import { TabList, TabSlot, TabTrigger, Tabs, type TabTriggerSlotProps } from "expo-router/ui";
import {
  Image,
  type LayoutChangeEvent,
  Platform,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import appIcon from "../../../assets/icon.png";
import { SheetRoom } from "./SheetRoom.ts";
import { useCurrentTab, usePlaces } from "./useCurrentTab.ts";

// Our own tab bar, for the web and Android: a bottom bar whose highlight moves to the chosen tab,
// and on a wide web page a side rail with the app icon (design-language.md, section 3). Each tab is a
// link to its screen inside a nav landmark, and the screen sits in the main landmark, as on a website.

// Each tab's glyph on a 24-point grid, outlined and filled when selected, as the phones' symbols are.
const tabs = [
  {
    name: "(uebersicht)",
    href: "/",
    label: "Übersicht",
    glyph: "M4 10.4 12 4l8 6.4V19a1 1 0 0 1-1 1h-4.5v-5.5h-5V20H5a1 1 0 0 1-1-1z",
  },
  {
    name: "(woche)",
    href: "/woche",
    label: "Meine Woche",
    glyph:
      "M5 5.5h14a1 1 0 0 1 1 1V19a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM4 10h16M8.5 3.5v4M15.5 3.5v4",
  },
  {
    name: "(noten)",
    href: "/noten",
    label: "Noten",
    glyph: "M12 3a5.5 5.5 0 1 1 0 11a5.5 5.5 0 0 1 0-11zM9 13.2 7.8 21 12 18.6 16.2 21 15 13.2",
  },
  {
    name: "(profil)",
    href: "/profil",
    label: "Profil",
    glyph: "M12 3.5a4 4 0 1 1 0 8a4 4 0 0 1 0-8zM4.5 20c.8-3.8 3.7-6.5 7.5-6.5s6.7 2.7 7.5 6.5z",
  },
] as const;

interface Look {
  readonly bar: string;
  readonly edge: string;
  readonly highlight: string;
  readonly chosen: string;
  readonly quiet: string;
}

/** The bar's colours: Android's static scheme (D48), and the web's own. */
function useLook(): Look {
  const { color } = Theme.useTheme();
  const chrome = Tokens.androidChrome[useColorScheme() === "dark" ? "dark" : "light"];

  return Platform.OS === "android"
    ? {
        bar: chrome.container,
        edge: chrome.container,
        highlight: chrome.indicator,
        chosen: chrome.onIndicator,
        quiet: color.inkSoft,
      }
    : {
        bar: color.surface,
        edge: color.hairline,
        highlight: color.accentTint,
        chosen: color.accent,
        quiet: color.inkSoft,
      };
}

export function BarTabs() {
  const { elevation } = Theme.useTheme();
  const look = useLook();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = Platform.OS === "web" && width >= Tokens.layout.wideBreakpoint;
  // At large text the bar shows the glyphs alone; each link keeps its name.
  const labelled = !useLargeText();
  const current = useCurrentTab();
  const { places, place } = usePlaces();
  const at = current === undefined ? undefined : places[current];
  const { layout, onLayout } = useLayout();

  const list = (
    <TabList
      role="navigation"
      style={[
        wide ? styles.rail : styles.bar,
        {
          backgroundColor: look.bar,
          borderColor: look.edge,
          paddingBottom: wide ? 0 : insets.bottom,
        },
      ]}
    >
      {at === undefined ? null : (
        <Glide
          // The rail and the bar place it anew, and it doesn't fly between them.
          key={wide ? "rail" : "bar"}
          spring="tab"
          x={at.x + (at.width - highlight.width) / 2}
          y={at.y}
          style={[styles.highlight, { backgroundColor: look.highlight }]}
        />
      )}
      {wide ? (
        <Image
          source={appIcon}
          accessibilityLabel="Studienbuch"
          style={[styles.icon, { boxShadow: elevation.card }]}
        />
      ) : null}
      {tabs.map(({ name, href, label, glyph }) => (
        <TabTrigger key={name} name={name} href={href} asChild>
          <TabItem
            label={label}
            glyph={glyph}
            wide={wide}
            labelled={labelled}
            look={look}
            onLayout={(event) => place(name, event.nativeEvent.layout)}
          />
        </TabTrigger>
      ))}
    </TabList>
  );

  return (
    // Android's back button leads from any tab to the Übersicht, and from there out of the app.
    <Tabs
      options={{ backBehavior: "initialRoute" }}
      style={[styles.tabs, { flexDirection: wide ? "row" : "column" }]}
    >
      {wide ? list : null}
      <View role="main" onLayout={onLayout} style={styles.screen}>
        <SheetRoom.Provider value={layout?.height}>
          <TabSlot />
        </SheetRoom.Provider>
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
  look,
  isFocused = false,
  ...props
}: Omit<TabTriggerSlotProps, "ref" | "onLayout"> & {
  readonly label: string;
  readonly glyph: string;
  readonly wide: boolean;
  readonly labelled: boolean;
  readonly look: Look;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const tint = isFocused ? look.chosen : look.quiet;

  return (
    <Press
      {...props}
      role={Platform.OS === "web" ? "link" : "tab"}
      aria-label={label}
      aria-current={isFocused ? "page" : undefined}
      aria-selected={Platform.OS === "web" ? undefined : isFocused}
      style={[styles.item, wide ? null : styles.barItem]}
    >
      <View style={styles.glyph}>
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
    </Press>
  );
}

const highlight = { width: 64, height: 32 };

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
  highlight: {
    ...highlight,
    position: "absolute",
    left: 0,
    top: 0,
    borderRadius: Tokens.radius.pill,
  },
  glyph: { ...highlight, alignItems: "center", justifyContent: "center" },
});
