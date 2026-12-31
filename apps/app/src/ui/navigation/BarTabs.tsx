import { Glide } from "@stu/ui/Glide";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeText } from "@stu/ui/useLargeText";
import { useLayout } from "@stu/ui/useLayout";
import {
  defaultTabsSlotRender,
  TabList,
  TabSlot,
  TabTrigger,
  Tabs,
  type TabTriggerSlotProps,
} from "expo-router/ui";
import type { ReactNode } from "react";
import {
  Image,
  type LayoutChangeEvent,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Path } from "react-native-svg";

import appIcon from "../../../assets/icon.png";
import type { AppTabsProps } from "./AppTabs.tsx";
import { PageFrame } from "./PageFrame.tsx";
import { SheetRoom } from "./SheetRoom.ts";
import { type Arrangement, useArrangement } from "./useArrangement.ts";
import { useCurrentTab, usePlaces } from "./useCurrentTab.ts";

// Our own tab bar, for the web and Android: a bottom bar whose highlight moves to the chosen tab, and
// on a wide web page a rail at the left with the student at its foot (`useArrangement`). Each tab is a
// link to its screen inside a nav landmark, and the screen sits in the main landmark, as on a website.

// Each tab's outlined glyph, 22 points tall on its own grid.
const tabs = [
  {
    name: "(uebersicht)",
    href: "/",
    label: "Übersicht",
    grid: 24,
    glyph: "M2.5 10.6 12 2.4l9.5 8.2M5 9v10.6h5v-5.4h4v5.4h5V9",
  },
  {
    name: "(woche)",
    href: "/woche",
    label: "Meine Woche",
    grid: 22,
    glyph:
      "M5.4 3.4h11.2A3.4 3.4 0 0 1 20 6.8v9.6a3.4 3.4 0 0 1-3.4 3.4H5.4A3.4 3.4 0 0 1 2 16.4V6.8a3.4 3.4 0 0 1 3.4-3.4zM2 8.6h18M7 1.6v3M15 1.6v3M7 13h.01M11 13h.01M15 13h.01M7 16.4h.01M11 16.4h.01",
  },
  {
    name: "(noten)",
    href: "/noten",
    label: "Noten",
    grid: 22,
    glyph:
      "M5.4 1.8 9 8.4M16.6 1.8 13 8.4M8.4 1.8 11 7l2.6-5.2M5.2 14.4a5.8 5.8 0 1 0 11.6 0a5.8 5.8 0 1 0-11.6 0M11 12.2v4.4M9.6 13.2l1.4-1",
  },
  {
    name: "(profil)",
    href: "/profil",
    label: "Profil",
    grid: 22,
    glyph:
      "M6.6 6.6a4.4 4.4 0 1 0 8.8 0a4.4 4.4 0 1 0-8.8 0M2.8 20c.6-4.6 4-6.4 8.2-6.4s7.6 1.8 8.2 6.4z",
  },
] as const;

type Tab = (typeof tabs)[number];

/**
 * Renders a tab before its first visit, once `FirstScreen.useShown` has added it. The web builds each
 * tab on its first visit.
 */
const builtAhead: typeof defaultTabsSlotRender = (tab, options) =>
  defaultTabsSlotRender(tab, { ...options, loaded: true });

export function BarTabs({ student }: AppTabsProps) {
  const { color, elevation } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const arrangement = useArrangement();
  const bar = arrangement === "bar";
  const beside = arrangement === "sidebar";
  // At large text the bar shows the glyphs alone; each link keeps its name.
  const labelled = !useLargeText();
  const current = useCurrentTab();
  const { places, place } = usePlaces(arrangement);
  const at = current === undefined ? undefined : places[current];
  const { layout, onLayout } = useLayout();
  const pillWidth = Math.min(pill.width, at?.width ?? pill.width);

  const contents = (
    <>
      {at === undefined ? null : (
        <Glide
          // Each arrangement places it anew, and it doesn't fly between them.
          key={arrangement}
          spring="tab"
          x={beside ? at.x : at.x + (at.width - pillWidth) / 2}
          y={at.y}
          style={[
            styles.pill,
            beside
              ? { width: at.width, height: at.height, backgroundColor: color.railPill }
              : { ...pill, width: pillWidth, backgroundColor: color.tabPill },
          ]}
        />
      )}
      {bar ? null : beside ? (
        <Text variant="title2" weight="black" style={[styles.brand, { color: color.accent }]}>
          Studienbuch
        </Text>
      ) : (
        <Image
          source={appIcon}
          accessibilityLabel="Studienbuch"
          style={[styles.icon, { boxShadow: elevation.card }]}
        />
      )}
      {tabs.map((tab, index) => (
        <TabTrigger key={tab.name} name={tab.name} href={tab.href} asChild>
          <TabItem
            tab={tab}
            position={`${String(index + 1)} von ${String(tabs.length)}`}
            arrangement={arrangement}
            labelled={labelled}
            onLayout={(event) => place(tab.name, event.nativeEvent.layout)}
          />
        </TabTrigger>
      ))}
      {bar ? null : <View style={styles.foot}>{student}</View>}
    </>
  );

  const list = bar ? (
    <TabList
      role={Platform.OS === "web" ? "navigation" : "tablist"}
      style={[
        styles.bar,
        { backgroundColor: color.tabBar, paddingBottom: insets.bottom + ringRoom },
      ]}
    >
      {contents}
    </TabList>
  ) : (
    <TabList asChild>
      <Rail beside={beside}>{contents}</Rail>
    </TabList>
  );

  return (
    <Tabs
      options={{
        // Android's back button leads from any tab to the Übersicht, and from there out of the app.
        backBehavior: "initialRoute",
      }}
      style={[styles.tabs, { flexDirection: bar ? "column" : "row" }]}
    >
      {bar ? null : list}
      <View role="main" onLayout={onLayout} style={styles.screen}>
        <SheetRoom.Provider value={layout?.height}>
          <PageFrame
            beside={bar ? 0 : beside ? Tokens.layout.sidebarWidth : Tokens.layout.railWidth}
          >
            <TabSlot renderFn={Platform.OS === "web" ? defaultTabsSlotRender : builtAhead} />
          </PageFrame>
        </SheetRoom.Provider>
      </View>
      {bar ? list : null}
    </Tabs>
  );
}

/**
 * The rail's own scroll view: in a window too low for it, the rail scrolls and the page beside it
 * stays. It leaves out the row layout TabList hands down, which a scroll view refuses.
 */
function Rail({ beside, children }: { readonly beside: boolean; readonly children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <ScrollView
      role="navigation"
      contentInsetAdjustmentBehavior="automatic"
      style={[styles.rail, beside ? styles.sidebar : null, { backgroundColor: color.canvas }]}
      contentContainerStyle={[styles.railContent, beside ? styles.sidebarContent : null]}
    >
      {children}
    </ScrollView>
  );
}

function TabItem({
  tab,
  position,
  arrangement,
  labelled,
  isFocused = false,
  ...props
}: Omit<TabTriggerSlotProps, "ref" | "onLayout"> & {
  readonly tab: Tab;
  /** Android's TalkBack counts only a list's items by itself, so the tab says its place. */
  readonly position: string;
  readonly arrangement: Arrangement;
  readonly labelled: boolean;
  readonly onLayout: (event: LayoutChangeEvent) => void;
}) {
  const { color } = Theme.useTheme();
  const tint = isFocused ? color.accent : color.inkSoft;
  const beside = arrangement === "sidebar";

  return (
    <Press
      {...props}
      role={Platform.OS === "web" ? "link" : "tab"}
      aria-label={tab.label}
      aria-current={isFocused ? "page" : undefined}
      aria-selected={Platform.OS === "web" ? undefined : isFocused}
      aria-valuetext={Platform.OS === "web" ? undefined : position}
      // After the trigger's own props, whose style would lay every item out as a row.
      style={[styles.item, items[arrangement]]}
    >
      <View style={beside ? styles.glyphBeside : styles.glyph}>
        <Svg
          width={(glyphHeight * tab.grid) / 22}
          height={glyphHeight}
          viewBox={`0 0 ${String(tab.grid)} 22`}
        >
          <Path
            d={tab.glyph}
            fill="none"
            stroke={tint}
            strokeWidth={2.3}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        </Svg>
      </View>
      {labelled ? (
        <Text variant={beside ? "headline" : "footnote"} weight="heavy" style={{ color: tint }}>
          {tab.label}
        </Text>
      ) : null}
    </Press>
  );
}

const glyphHeight = 24;

/** Keeps the browser's focus ring around an item inside the bar's or the rail's edges. */
const ringRoom = Tokens.space.xs;

/** The highlight behind a glyph with its name below, narrower where a tab is: in a browser at 200 %. */
const pill = { width: 66, height: 34 };

const styles = StyleSheet.create({
  tabs: { flex: 1 },
  screen: { flex: 1 },
  bar: {
    flexDirection: "row",
    justifyContent: "center",
    paddingTop: Tokens.space.sm,
    paddingHorizontal: ringRoom,
  },
  rail: { width: Tokens.layout.railWidth, flexGrow: 0, flexShrink: 0 },
  railContent: {
    flexGrow: 1,
    alignItems: "center",
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.xl,
  },
  sidebar: { width: Tokens.layout.sidebarWidth },
  sidebarContent: { alignItems: "stretch", gap: 0, paddingHorizontal: Tokens.space.md },
  icon: {
    width: 48,
    height: 48,
    borderRadius: Tokens.radius.cell + 2,
    marginBottom: Tokens.space.md,
  },
  brand: { paddingHorizontal: Tokens.space.lg, marginBottom: Tokens.space.xl },
  // The rail's rest, so the student stands at its bottom.
  foot: {
    flexGrow: 1,
    maxWidth: "100%",
    justifyContent: "flex-end",
    paddingTop: Tokens.space.md,
  },
  item: {
    minHeight: Tokens.layout.minTarget,
    // The browser's focus ring follows it.
    borderRadius: Tokens.radius.field,
    alignItems: "center",
    cursor: "pointer",
  },
  pill: { position: "absolute", left: 0, top: 0, borderRadius: Tokens.radius.pill },
  glyph: { ...pill, maxWidth: "100%", alignItems: "center", justifyContent: "center" },
  glyphBeside: { width: 27, alignItems: "center" },
});

const items = StyleSheet.create({
  // The phone bar shares its width between the tabs, as Android's navigation bar does, so four fit
  // a 320-point phone.
  bar: {
    flex: 1,
    minWidth: 0,
    maxWidth: 168,
    gap: Tokens.space.xs,
    paddingBottom: Tokens.space.sm - ringRoom,
  },
  rail: {
    minWidth: Tokens.layout.railWidth - 2 * ringRoom,
    gap: Tokens.space.xs,
    paddingBottom: Tokens.space.sm,
  },
  sidebar: {
    borderRadius: Tokens.radius.pill,
    flexDirection: "row",
    gap: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
  },
});
