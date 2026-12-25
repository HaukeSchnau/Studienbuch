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
import { Account } from "../account/Account.ts";
import { ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { KeyProblem, keyReasonOf, MethodRow } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { ownDevice } from "./OwnDeviceScreen.tsx";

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
  const now = status.pipe(AsyncResult.value, Option.getOrUndefined);
  const current = now?._tag;

  const nothingOpens =
    now?._tag === "Locked" && Option.exists(now.opens, ({ passkey: any, card }) => !any && !card);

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
        <ProblemText reason={Option.map(reasonOf(passkey), Account.withoutPasskey("unlock"))} />
        {/* What the last try ran into takes the place of the sign-in's reason. */}
        {Option.isSome(reasonOf(passkey)) ? null : (
          <KeyProblem reason={Option.orElse(keyReasonOf(passkey), () => signInProblem)} />
        )}
        {now?._tag === "Unanswered" ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {now.why === "offline"
              ? "Zum Entsperren brauchst du einmal Internet."
              : NotebookKeys.sentence[now.why]}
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
      {/* The rest of `NotebookKeys.lockedSentence`, which has no room above the tabs. Words approved
          by the legal thread on 25.12.2026. */}
      {nothingOpens ? (
        <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
          Öffne Studienbuch auf einem Gerät, auf dem dein Notizbuch noch offen ist, und erstell dort
          eine Notfallkarte. Damit entsperrst du es hier. Gibt es kein solches Gerät mehr, kann
          niemand deine Einträge öffnen, auch Studienbuch nicht. Stundenplan und Kurse bleiben.
        </Text>
      ) : null}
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
