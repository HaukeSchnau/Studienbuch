import { useAtom, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { KeyProblem, keyReasonOf } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import type { WaysIn as Ways } from "./WaysIn.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { WayRow } from "./WaysInUi.tsx";

/**
 * The passkeys that opened the notebook when `remember` first saw the list, in the screen's memory
 * only. A confirmation, a review or a removal may take their links away after that.
 */
export function useOpenedBefore() {
  const [passkeys, setPasskeys] = useState<ReadonlyArray<Ways.Passkey>>([]);

  const remember = (rows: Ways.Rows) =>
    setPasskeys((known) => (known.length > 0 ? known : WaysIn.linked(rows)));

  return { passkeys, remember };
}

const linkedText = "Passkey verbunden. Er öffnet dein Notizbuch wieder.";

/**
 * Those of `passkeys`, which opened the notebook before a renewal, that lost their link with it,
 * until the student used each once here. `whose` names them, such as "Dein Passkey vom iPhone", and
 * `dropped` says that the renewal took all their links.
 */
export function ReconnectPasskeys({
  accountId,
  passkeys,
  dropped = false,
  whose,
}: {
  readonly accountId: string;
  readonly passkeys: ReadonlyArray<Ways.Passkey>;
  readonly dropped?: boolean;
  readonly whose: string;
}) {
  const { color } = Theme.useTheme();
  const [linking, link] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });

  // The list says which passkey the student used; the prompt alone doesn't.
  const now = Option.map(
    AsyncResult.value(useAtomValue(WaysInState.shown(accountId))),
    ({ rows }) => rows,
  );

  const unlinked = WaysIn.toLinkAgain(passkeys, now, dropped);

  const linkedAgain = passkeys.some((row) =>
    Option.exists(now, (rows) => WaysIn.linkSince(row, rows) === "again"),
  );

  return (
    <>
      {linkedAgain ? (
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
      {unlinked.length === 0 ? null : (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Heading variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            Passkey neu verbinden
          </Heading>
          <Text variant="subhead" style={{ color: color.warning }}>
            {`${whose} meldet dich weiter an. Dein Notizbuch öffnet er wieder, sobald du ihn hier einmal benutzt.`}
          </Text>
          <View>
            {unlinked.map((row) => (
              <WayRow key={row.key} row={row} detail={row.facts} />
            ))}
          </View>
          <Button
            label="Passkey jetzt verbinden"
            kind="outline"
            block
            busy={linking.waiting}
            onPress={() => void link()}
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
