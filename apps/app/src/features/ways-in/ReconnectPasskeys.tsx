import { useAtom, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StyleSheet, View } from "react-native";

import { ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { KeyProblem, keyReasonOf } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { signsInOnly, useUsedHere } from "./LinkPasskey.tsx";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { WayRow } from "./WaysInUi.tsx";

const linkedText = "Passkey verbunden. Er öffnet dein Notizbuch wieder.";

/**
 * The passkeys that opened the notebook until a renewal, until the student used each once here
 * (`WaysIn.toLinkAgain`), and what the last one used can do.
 */
export function ReconnectPasskeys({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();
  const [linking, link] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });
  const { found, setFound } = useUsedHere();

  const shown = AsyncResult.value(useAtomValue(WaysInState.shown(accountId)));
  const waiting = Option.match(shown, { onNone: () => [], onSome: WaysIn.toLinkAgain });

  const linked = Option.exists(Option.all([found, shown]), ([used, now]) =>
    WaysIn.linked(now.rows).some((row) => row.credentialId === used.credentialId),
  );

  const use = async () => {
    setFound(Option.none());
    const exit = await link();

    if (Exit.isSuccess(exit)) setFound(Option.some(exit.value));
  };

  return (
    <>
      {linked ? (
        <Card padded>
          <Alert announcement={linkedText} style={styles.status}>
            <StatusSticker status="confirmed" size={32} />
            <View style={styles.grow}>
              <Text variant="subhead" style={{ color: color.inkSoft }}>
                {linkedText}
              </Text>
            </View>
          </Alert>
        </Card>
      ) : null}
      {waiting.length === 0 ? null : (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Heading variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            Passkey neu verbinden
          </Heading>
          {Option.exists(found, ({ can }) => can === "signs-in-only") ? (
            <Alert announcement={signsInOnly}>
              <Text variant="subhead">{signsInOnly}</Text>
            </Alert>
          ) : (
            <Text variant="subhead" style={{ color: color.warning }}>
              Dein Passkey meldet dich weiter an. Dein Notizbuch öffnet er wieder, sobald du ihn
              hier einmal benutzt.
            </Text>
          )}
          <View>
            {waiting.map((row) => (
              <WayRow key={row.key} row={row} detail={row.facts} />
            ))}
          </View>
          <Button
            label="Passkey jetzt verbinden"
            kind="outline"
            block
            busy={linking.waiting}
            onPress={() => void use()}
          />
          <ProblemText reason={reasonOf(linking)} />
          <KeyProblem reason={keyReasonOf(linking)} />
        </View>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", gap: Tokens.space.md, alignItems: "flex-start" },
  grow: { flex: 1, gap: Tokens.space.xs },
  marked: {
    borderRadius: Tokens.radius.card,
    padding: Tokens.layout.cardPadding,
    gap: Tokens.space.sm,
  },
});
