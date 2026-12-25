import { useAtom, useAtomMount, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StyleSheet, View } from "react-native";

import type { DeviceOwner } from "../../infra/device-owner/DeviceOwner.ts";
import { GateShell } from "../../ui/AuthShell.tsx";
import { ProblemBox } from "../account/AccountForm.tsx";
import { AccountState } from "../account/AccountState.ts";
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
 * untouched. An account at its school's end has no copy elsewhere, so only its owner gets past.
 */
export function LockScreen() {
  const { color } = Theme.useTheme();
  const [result, unlock] = useAtom(AppLockState.unlock);
  const lastCopy = Option.isSome(useAtomValue(AccountState.heldAtSchoolEnd));

  useAtomMount(AppLockState.askOnShow);

  const problem = Option.flatMap(AsyncResult.error(result), (error) =>
    error.reason === "cancelled" ? Option.none() : Option.some(sentence[error.reason]),
  );

  return (
    <GateShell
      below={
        lastCopy ? null : (
          <View style={styles.signOut}>
            <SignOutButton offerCard={false} />
          </View>
        )
      }
    >
      <View style={styles.card}>
        <Heading variant="title2" weight="bold" accessibilityRole="header" aria-level={1}>
          Studienbuch ist gesperrt
        </Heading>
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
    </GateShell>
  );
}

const styles = StyleSheet.create({
  card: { gap: Tokens.space.md },
  signOut: { marginTop: Tokens.space.lg },
});
