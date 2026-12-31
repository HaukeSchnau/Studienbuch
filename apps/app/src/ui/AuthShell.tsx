import { AuthBackdrop } from "@stu/ui/AuthBackdrop";
import { AuthCard } from "@stu/ui/AuthCard";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Image, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import appIcon from "../../assets/icon.png";

/**
 * The old web's frame, with the pastel backdrop, the logo and one card, for a screen that stands in
 * place of the app's routes, such as the app lock. No route is mounted then, so it has no way back
 * and no scroll view of a stack to register.
 */
export function GateShell({
  children,
  below,
}: {
  readonly children: ReactNode;
  readonly below?: ReactNode;
}) {
  const insets = useSafeAreaInsets();

  return (
    <AuthBackdrop>
      <StatusBar style="auto" />
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- a gate has no header or tab bar to scroll under. */}
      <ScrollView
        contentContainerStyle={[
          styles.gate,
          {
            paddingTop: insets.top + Tokens.space.xxxl,
            paddingBottom: insets.bottom + Tokens.space.xxxl,
          },
        ]}
      >
        <View role="main" style={styles.column}>
          <AuthCard
            above={
              <View style={styles.wordmark}>
                <Wordmark />
              </View>
            }
            below={below}
          >
            {children}
          </AuthCard>
        </View>
      </ScrollView>
    </AuthBackdrop>
  );
}

/** The app's icon and name above the card, as the old web's Wordmark. */
export function Wordmark() {
  const { color, elevation } = Theme.useTheme();

  return (
    <View style={styles.wordmarkRow}>
      <Image
        source={appIcon}
        accessibilityIgnoresInvertColors
        style={[styles.icon, { boxShadow: elevation.card }]}
      />
      <Text variant="headline" weight="bold" style={[styles.name, { color: color.accent }]}>
        Studienbuch
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  gate: { flexGrow: 1, justifyContent: "center", paddingHorizontal: Tokens.layout.gutter },
  // max-w-md
  column: { width: "100%", maxWidth: 448, alignSelf: "center" },
  wordmark: { alignItems: "center", marginBottom: Tokens.space.xl },
  wordmarkRow: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  icon: { width: 32, height: 32, borderRadius: 8 },
  // text-lg
  name: { fontSize: 18, lineHeight: 28 },
});
