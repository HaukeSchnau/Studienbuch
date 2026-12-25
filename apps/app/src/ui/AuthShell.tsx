import { Press } from "@stu/ui/Press";
import { Arrive } from "@stu/ui/Arrive";
import { AuthBackdrop } from "@stu/ui/AuthBackdrop";
import { AuthCard } from "@stu/ui/AuthCard";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useCanGoBack, useRouter } from "expo-router";
import { HeaderShownContext } from "expo-router/react-navigation";
import { StatusBar } from "expo-status-bar";
import { type ReactNode, use } from "react";
import { Image, Platform, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import appIcon from "../../assets/icon.png";
import { Links } from "./Links.ts";
import { HeaderBack } from "./navigation/HeaderBack.tsx";
import { Scroll, useScroll } from "./scroll-around.ts";

export interface AuthShellProps {
  readonly children: ReactNode;
  /** It stands in place of the tabs, where back would only turn the page behind it. */
  readonly overTabs?: boolean;
}

/**
 * The frame of every step before the app proper, ported from the old web's AuthShell: the pastel
 * backdrop, the logo, one card that grows and shrinks around its content, and the legal links below.
 * On iOS a round button leads back, as in the legacy app; Android has its system back and the
 * browser its history.
 */
export function AuthShell({ children, overTabs = false }: AuthShellProps) {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  // The layout stays mounted while its steps change, so it must follow the stack.
  const canGoBack = useCanGoBack();
  // The key screens' stack has a header, which holds the way back there.
  const headed = use(HeaderShownContext);
  const scroll = useScroll();

  return (
    <AuthBackdrop>
      <StatusBar style="auto" />
      <ScrollView
        ref={scroll}
        contentContainerStyle={[
          styles.scroll,
          // iOS insets the scroll view by the safe area itself.
          Platform.OS === "ios"
            ? null
            : {
                paddingTop: insets.top + Tokens.space.xxl,
                paddingBottom: insets.bottom + Tokens.space.xxl,
              },
        ]}
        contentInsetAdjustmentBehavior="automatic"
        // Forms stay reachable above the keyboard, and a tap on a button doesn't only close it.
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
      >
        <View role="main" style={styles.column}>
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
            <Scroll value={scroll}>{children}</Scroll>
          </AuthCard>
        </View>
      </ScrollView>
      {headed ? (
        <HeaderBack to="/" />
      ) : Platform.OS === "ios" && canGoBack && !overTabs ? (
        <BackButton top={insets.top + Tokens.space.lg} onPress={() => router.back()} />
      ) : null}
    </AuthBackdrop>
  );
}

/**
 * The same card for a screen that stands in place of the app's routes, such as the app lock. No
 * route is mounted then, so it has no way back and no scroll view of a stack to register.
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

/**
 * Impressum and Datenschutz from the landing page. The browser opens them in a new tab, so a
 * half-typed form stays where it was; the phones open them in the browser.
 */
function Legal() {
  const { color } = Theme.useTheme();

  return Links.legal.length === 0 ? null : (
    <View style={styles.legal}>
      {Links.legal.map((page) => (
        <Press
          key={page.path}
          accessibilityRole="link"
          {...Links.press(page.href)}
          style={({ pressed }) => [styles.legalLink, pressed ? styles.pressed : null]}
        >
          <Text variant="subhead" style={[styles.legalText, { color: color.inkSoft }]}>
            {page.label}
          </Text>
        </Press>
      ))}
    </View>
  );
}

/** The legacy app's round button back to the previous step. */
function BackButton({ top, onPress }: { readonly top: number; readonly onPress: () => void }) {
  const { color, elevation } = Theme.useTheme();

  return (
    <Press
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
    </Press>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: Tokens.layout.gutter,
    paddingVertical: Tokens.space.xxl,
  },
  gate: { flexGrow: 1, justifyContent: "center", paddingHorizontal: Tokens.layout.gutter },
  // max-w-md
  column: { width: "100%", maxWidth: 448, alignSelf: "center" },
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
