import { Arrive } from "@stu/ui/Arrive";
import { AuthBackdrop } from "@stu/ui/AuthBackdrop";
import { AuthCard } from "@stu/ui/AuthCard";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useCanGoBack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import type { ReactNode } from "react";
import { Image, Platform, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import appIcon from "../../assets/icon.png";
import { Links } from "./Links.ts";

export interface AuthShellProps {
  readonly children: ReactNode;
  /** The way out at the top right, such as "Abmelden", where no step's height moves it. */
  readonly corner?: ReactNode;
}

/**
 * The frame of every step before the app proper, ported from the old web's AuthShell: the pastel
 * backdrop, the logo, one card that grows and shrinks around its content, and the legal links below.
 * On iOS a round button leads back, as in the legacy app; Android has its system back and the
 * browser its history.
 */
export function AuthShell({ children, corner }: AuthShellProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The layout stays mounted while its steps change, so it must follow the stack.
  const canGoBack = useCanGoBack();

  return (
    <AuthBackdrop>
      <StatusBar style="auto" />
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + (corner === undefined ? Tokens.space.xxl : Tokens.space.lg),
            paddingBottom: insets.bottom + Tokens.space.xxl,
          },
        ]}
        // The padding holds the safe area. As an inset of iOS's own it would be room to scroll, where
        // a short step stays pushed up under the status bar once the keyboard has gone.
        contentInsetAdjustmentBehavior="never"
        // Forms stay reachable above the keyboard, and a tap on a button doesn't only close it.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        {/* In the flow, so at large text it takes its room instead of covering the logo. */}
        {corner === undefined ? null : <View style={styles.corner}>{corner}</View>}
        <View role="main" style={[styles.column, corner === undefined ? null : styles.centred]}>
          <AuthCard
            above={
              <Arrive style={styles.wordmark}>
                <Wordmark />
              </Arrive>
            }
            below={
              <Arrive delay={220}>
                <Legal />
              </Arrive>
            }
          >
            {children}
          </AuthCard>
        </View>
      </ScrollView>
      {Platform.OS === "ios" && canGoBack ? (
        <BackButton top={insets.top + Tokens.space.lg} onPress={() => router.back()} />
      ) : null}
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

/**
 * Impressum and Datenschutz from the landing page. The browser opens them in a new tab, so a
 * half-typed form stays where it was; the phones open them in the browser.
 */
function Legal() {
  const { color } = Theme.useTheme();

  return Links.legal.length === 0 ? null : (
    <View style={styles.legal}>
      {Links.legal.map((page) => (
        <Pressable
          key={page.path}
          accessibilityRole="link"
          {...Links.press(page.href)}
          style={({ pressed }) => [styles.legalLink, pressed ? styles.pressed : null]}
        >
          <Text variant="subhead" style={[styles.legalText, { color: color.inkSoft }]}>
            {page.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

/** The legacy app's round button back to the previous step. */
function BackButton({ top, onPress }: { readonly top: number; readonly onPress: () => void }) {
  const { color, elevation } = Theme.useTheme();

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Zurück"
      onPress={onPress}
      style={({ pressed }) => [
        styles.back,
        { top, backgroundColor: color.surface, boxShadow: elevation.float },
        pressed ? styles.pressed : null,
      ]}
    >
      <Icon name="back" color={color.ink} size={24} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: Tokens.layout.gutter,
  },
  // max-w-md
  column: { width: "100%", maxWidth: 448, alignSelf: "center" },
  corner: { alignItems: "flex-end" },
  // Takes the height the corner leaves, so only the card moves with a step's height.
  centred: { flexGrow: 1, justifyContent: "center" },
  wordmark: { alignItems: "center", marginBottom: Tokens.space.xl },
  wordmarkRow: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  icon: { width: 32, height: 32, borderRadius: 8 },
  // text-lg
  name: { fontSize: 18, lineHeight: 28 },
  legal: {
    flexDirection: "row",
    justifyContent: "center",
    gap: Tokens.space.lg,
    marginTop: Tokens.space.xs,
  },
  legalLink: { minHeight: Tokens.layout.minTarget, justifyContent: "center", cursor: "pointer" },
  // text-sm
  legalText: { fontSize: 14, lineHeight: 20, fontWeight: "400" },
  back: {
    position: "absolute",
    left: Tokens.space.lg,
    width: 44,
    height: 44,
    borderRadius: Tokens.radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: { opacity: 0.6 },
});
