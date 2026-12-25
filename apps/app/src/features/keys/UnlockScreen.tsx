import { useAtom, useAtomValue } from "@effect/atom-react";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { passwordManager } from "../../infra/password-manager/platform.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { ProblemBox, ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { KeyProblem, keyReasonOf, MethodRow } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { ownDevice } from "./OwnDeviceScreen.tsx";

// The sign-in screen's sentence sends the student to a sign-in, which this device has already.
const noPasskeyHere =
  "Auf diesem Gerät gibt es keinen Passkey für Studienbuch. Nimm deine Notfallkarte, oder erstell eine auf einem Gerät, das dein Notizbuch noch öffnet.";

/** "Notizbuch entsperren": the ways a signed-in device without the notebook's key gets it. */
export function UnlockScreen() {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => <Redirect href="/anmelden" />,
    onSome: (accountId) => <Unlock accountId={accountId} />,
  });
}

function Unlock({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const status = useAtomValue(KeysState.status(accountId));
  const signInProblem = useAtomValue(KeysState.signInProblem);
  const [passkey, withPasskey] = useAtom(KeysState.withPasskey(accountId));
  const current = status.pipe(AsyncResult.value, Option.getOrUndefined)?._tag;

  // A device whose key the account renewed elsewhere holds one, and unlocks again here.
  const behind = Option.contains(KeysState.useHeld(accountId), "keys-behind");

  if (current === "Unlocked" && !behind) return <Redirect href="/" />;

  return (
    <HeroScreen
      title="Notizbuch entsperren"
      subtitle="Du bist angemeldet. Deine Hausaufgaben sind verschlüsselt."
      back="/"
    >
      <Card padded>
        <View style={styles.rows}>
          <MethodRow
            glyph="passkey"
            title="Mit Passkey"
            detail="Face ID, Fingerabdruck oder Displaysperre"
            busy={passkey.waiting}
            onPress={() => withPasskey()}
          />
          <View style={[styles.rule, { backgroundColor: color.hairline }]} />
          <MethodRow
            glyph="code"
            title="Mit der Notfallkarte"
            detail={
              Option.isSome(passwordManager)
                ? "Den Code eintippen oder aus dem Passwortmanager holen"
                : "Den Code von deiner Karte eintippen"
            }
            onPress={() => router.push("/notfallkarte")}
          />
        </View>
        {Option.contains(reasonOf(passkey), "passkey-none") ? (
          <ProblemBox>{noPasskeyHere}</ProblemBox>
        ) : (
          <ProblemText reason={reasonOf(passkey)} />
        )}
        <KeyProblem reason={Option.orElse(keyReasonOf(passkey), () => signInProblem)} />
        {current === "Offline" ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            Zum Entsperren brauchst du einmal Internet.
          </Text>
        ) : null}
        {current === "NotHere" ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {ownDevice}
          </Text>
        ) : null}
      </Card>
      <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
        Studienbuch selbst hat keinen Schlüssel zu deinem Notizbuch. Nur deine Geräte, dein Passkey
        und deine Notfallkarte können es öffnen.
      </Text>
      {/* Without a passkey or card the notebook stays shut, and the student needs a way out. */}
      <SignOutButton />
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  rows: { gap: 0 },
  rule: { height: StyleSheet.hairlineWidth },
  note: { paddingHorizontal: Tokens.space.lg },
});
