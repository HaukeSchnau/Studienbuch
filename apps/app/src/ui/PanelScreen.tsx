import { Press } from "@stu/ui/Press";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import type { ReactNode } from "react";
import { Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useHeroCover } from "./HeroScreen.tsx";
import { TopStatusBar } from "./TopStatusBar.tsx";

export interface PanelScreenProps {
  readonly title: string;
  /** The arrow before the title. */
  readonly onBack: () => void;
  /** Under the title, such as the sync status. */
  readonly status?: ReactNode;
  /** On the white sheet. */
  readonly children?: ReactNode;
}

/**
 * One homework's page as the Flutter app drew it, until its new look is drawn: a short blue header,
 * the way back and the title in white, and a white sheet with round top corners over its bottom. The
 * header draws its own arrow on every platform; the phones' back gestures work as everywhere else.
 */
export function PanelScreen({ title, onBack, status, children }: PanelScreenProps) {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const { overCanvas, onHeroEnd, onScroll } = useHeroCover(insets.top);

  return (
    <View style={[styles.screen, { backgroundColor: color.surface }]}>
      <TopStatusBar style={overCanvas ? "auto" : "light"} />
      {/* Overscroll above the header shows its blue. */}
      <View style={[styles.overscroll, { backgroundColor: color.panel }]} />
      <ScrollView
        style={styles.screen}
        contentContainerStyle={[styles.grow, { backgroundColor: color.surface }]}
        // On iOS the content then ends above the tab bar, and starts below the status bar.
        contentInsetAdjustmentBehavior="automatic"
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        {/* The header's blue reaches below the sheet's top, which covers it only once it holds more. */}
        <View style={styles.clip}>
          <View
            style={[styles.header, { backgroundColor: color.panel, paddingTop: top(insets.top) }]}
            onLayout={(event) => {
              const { y, height } = event.nativeEvent.layout;

              onHeroEnd(y + height - Tokens.radius.panel);
            }}
          >
            <View style={[styles.column, styles.row]}>
              <Press
                accessibilityRole="button"
                accessibilityLabel="Zurück"
                onPress={onBack}
                style={({ pressed }) => [styles.glyph, pressed ? styles.pressed : null]}
              >
                <Icon name="arrowBack" color={onPanel} size={28} />
              </Press>
              <Text variant="title2" accessibilityRole="header" style={styles.title}>
                {title}
              </Text>
            </View>
            {status === undefined ? null : (
              <View style={[styles.column, styles.status]}>{status}</View>
            )}
          </View>
          <View style={[styles.sheet, { backgroundColor: color.surface }]}>
            <View style={styles.column}>{children}</View>
          </View>
        </View>
        <View style={styles.end} />
      </ScrollView>
      {overCanvas && Platform.OS !== "web" ? (
        <View
          style={[styles.statusStrip, { height: insets.top, backgroundColor: color.surface }]}
        />
      ) : null}
    </View>
  );
}

// The sheet's content and the status start here, near the back arrow's drawn edge.
const inset = Tokens.space.xl;

// The panel is blue in both schemes, so its text is white.
const onPanel = "#FFFFFF";

// iOS insets the scroll view below the status bar itself, as on HeroScreen.
const top = (statusBar: number) =>
  Platform.select({
    ios: Tokens.space.sm,
    android: statusBar + Tokens.space.sm,
    default: Tokens.space.sm,
  });

const styles = StyleSheet.create({
  screen: { flex: 1 },
  grow: { flexGrow: 1 },
  overscroll: { position: "absolute", top: 0, left: 0, right: 0, height: "50%" },
  header: { paddingBottom: Tokens.radius.panel + Tokens.space.lg, overflow: "hidden" },
  column: { width: "100%", maxWidth: Tokens.layout.contentMaxWidth, alignSelf: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.xs,
    paddingHorizontal: Tokens.layout.gutter - Tokens.space.xs,
  },
  title: { flex: 1, color: onPanel },
  status: { paddingHorizontal: inset },
  glyph: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  pressed: { opacity: 0.6 },
  sheet: {
    marginTop: -Tokens.radius.panel,
    borderTopLeftRadius: Tokens.radius.panel,
    borderTopRightRadius: Tokens.radius.panel,
    paddingTop: Tokens.space.xl,
    paddingHorizontal: inset,
  },
  clip: { overflow: "hidden" },
  end: { height: Tokens.space.xxxl },
  statusStrip: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0.94 },
});
