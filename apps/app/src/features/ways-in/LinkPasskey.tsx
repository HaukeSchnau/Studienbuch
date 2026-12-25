import { useAtom, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { KeyProblem, keyReasonOf } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import type { NotebookKeys } from "../keys/NotebookKeys.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";

const opens = "Passkey verbunden. Er öffnet dein Notizbuch.";

const signsInOnly =
  "Dein Passkey meldet dich an. Dein Notizbuch kann er nicht öffnen, deshalb ist eine Notfallkarte wichtig.";

/** What the passkey the student used here can do, in this screen's memory only. */
export function useLinkedHere() {
  const [found, setFound] = useState(Option.none<KeysState.UsedPasskey>());

  return { found, setFound };
}

/**
 * For a student whose passkey only signs in while no card opens the notebook either
 * (`WaysIn.passkeyUnlinked`): using it once shows whether it can, and links it. One that can
 * only sign in says so here, and the card becomes the way. Words approved by the legal thread on
 * 25.12.2026.
 */
export function LinkPasskey({
  accountId,
  creating,
  cardProblem,
  onCard,
}: {
  readonly accountId: string;
  readonly creating: boolean;
  /** Why "Notfallkarte erstellen" failed. */
  readonly cardProblem: Option.Option<NotebookKeys.Reason>;
  /** "Notfallkarte erstellen", as the screen below does it. */
  readonly onCard: () => void;
}) {
  const now = AsyncResult.value(useAtomValue(WaysInState.shown(accountId)));
  const [linking, link] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });
  const { found, setFound } = useLinkedHere();
  const onlySignsIn = Option.exists(found, ({ can }) => can === "signs-in-only");

  const step = Option.match(now, {
    onNone: () => "nothing" as const,
    onSome: (listed) =>
      WaysIn.linkStep(
        listed,
        Option.map(found, ({ credentialId }) => credentialId),
      ),
  });

  if (step === "nothing") return null;

  if (step === "linked") {
    return (
      <Card padded>
        <Alert announcement={opens} style={styles.status}>
          <StatusSticker status="confirmed" size={32} />
          <Text variant="subhead" style={styles.grow}>
            {opens}
          </Text>
        </Alert>
      </Card>
    );
  }

  const use = async () => {
    setFound(Option.none());
    const exit = await link();

    if (Exit.isSuccess(exit)) setFound(Option.some(exit.value));
  };

  const passkey = (
    <Button
      label="Passkey jetzt verbinden"
      kind={onlySignsIn ? "quiet" : "filled"}
      block
      busy={linking.waiting}
      onPress={() => void use()}
    />
  );

  const card = (
    <Button
      label="Notfallkarte erstellen"
      kind={onlySignsIn ? "filled" : "quiet"}
      block
      busy={creating}
      onPress={onCard}
    />
  );

  return (
    <Card padded title="Notizbuch absichern">
      {onlySignsIn ? (
        <Alert announcement={signsInOnly}>
          <Text variant="subhead">{signsInOnly}</Text>
        </Alert>
      ) : (
        <Text variant="subhead">
          Benutz deinen Passkey hier einmal. Dann prüft Studienbuch, ob er dein Notizbuch auch auf
          einem neuen Gerät öffnen kann. Klappt das nicht, erstell eine Notfallkarte.
        </Text>
      )}
      <ProblemText reason={reasonOf(linking)} />
      <KeyProblem reason={Option.orElse(keyReasonOf(linking), () => cardProblem)} />
      <View style={styles.actions}>
        {onlySignsIn ? card : passkey}
        {onlySignsIn ? passkey : card}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", gap: Tokens.space.md, alignItems: "center" },
  grow: { flex: 1 },
  actions: { gap: Tokens.space.md },
});
