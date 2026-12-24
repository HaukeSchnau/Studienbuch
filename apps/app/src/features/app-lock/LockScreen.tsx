import { useAtom, useAtomMount } from "@effect/atom-react";
import { AuthBackdrop } from "@stu/ui/AuthBackdrop";
import { AuthCard } from "@stu/ui/AuthCard";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StatusBar } from "expo-status-bar";
import { ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { Wordmark } from "../../ui/AuthShell.tsx";
import { ProblemBox } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { AppLockState } from "./AppLockState.ts";

const sentence: Record<Exclude<DeviceOwner.Refused["reason"], "cancelled">, string> = {
  "no-lock":
    "Auf diesem Gerät ist keine Displaysperre mehr eingerichtet. Richte sie wieder ein, um Studienbuch zu entsperren.",
  lockout: "Zu viele Versuche. Entsperre zuerst dein Gerät, dann versuch es noch mal.",
  failed: "Entsperren hat nicht geklappt. Versuch es noch mal.",
};

/**
 * What the app shows while the lock is closed: no tab, no route, nothing of the account. It asks
 * for the owner as it appears, and again on "Entsperren". A student who can't unlock signs out,
 * which deletes this device's copy after the usual question; the notebook's keys elsewhere are
 * untouched.
 */
export function LockScreen() {
  const { color } = Theme.useTheme();
  const insets = useSafeAreaInsets();
  const [result, unlock] = useAtom(AppLockState.unlock);

  useAtomMount(AppLockState.askOnShow);

  const problem = Option.flatMap(AsyncResult.error(result), (error) =>
    error.reason === "cancelled" ? Option.none() : Option.some(sentence[error.reason]),
  );

  return (
    <AuthBackdrop>
      <StatusBar style="auto" />
      {/* oxlint-disable-next-line studienbuch/require-registered-list-scroll -- the lock screen has no header or tab bar to scroll under. */}
      <ScrollView
        contentContainerStyle={[
          styles.scroll,
          {
            paddingTop: insets.top + Tokens.space.xxxl,
            paddingBottom: insets.bottom + Tokens.space.xxxl,
          },
        ]}
      >
        <View style={styles.column}>
          <AuthCard
            above={
              <View style={styles.wordmark}>
                <Wordmark />
              </View>
            }
            below={
              <View style={styles.signOut}>
                <SignOutButton offerCard={false} />
              </View>
            }
          >
            <View style={styles.card}>
              <Text variant="title2" weight="bold" accessibilityRole="header" aria-level={1}>
                Studienbuch ist gesperrt
              </Text>
              <Text variant="body" style={{ color: color.inkSoft }}>
                Entsperre es, um deinen Plan und dein Notizbuch zu sehen.
              </Text>
              {Option.match(problem, {
                onNone: () => null,
                onSome: (text) => <ProblemBox>{text}</ProblemBox>,
              })}
              <Button
                kind="action"
                icon="lock"
                label="Entsperren"
                block
                busy={result.waiting}
                onPress={() => unlock()}
              />
            </View>
          </AuthCard>
        </View>
      </ScrollView>
    </AuthBackdrop>
  );
}

const styles = StyleSheet.create({
  scroll: { flexGrow: 1, justifyContent: "center", paddingHorizontal: Tokens.layout.gutter },
  column: { width: "100%", maxWidth: 448, alignSelf: "center" },
  wordmark: { alignItems: "center", marginBottom: Tokens.space.xl },
  card: { gap: Tokens.space.md },
  signOut: { marginTop: Tokens.space.lg },
});
