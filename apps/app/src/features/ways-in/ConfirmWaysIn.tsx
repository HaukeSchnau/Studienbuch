import { useAtom, useAtomMount, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useState, type ReactNode } from "react";

import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { refusalOf } from "./WaysInUi.tsx";

const why =
  "Wir mussten unseren Server auf einen älteren Stand zurücksetzen. Ein Gerät, das du entfernt hattest, kann dadurch wieder angemeldet sein. Bestätige kurz, dass du es bist, und schau dir dann deine Geräte an. Danach gleichen sich deine Einträge wieder ab.";

/** What the last "Ja, das gehört alles mir" was refused with. */
export function useConfirmWaysIn() {
  const [said, setSaid] = useState(Option.none<string>());

  return { said, setSaid };
}

/**
 * "Kurz bestätigen" around the list in `children`, while a renewal of the key waits for it. After a
 * restore of the server, which may have signed a removed phone in again (ADR 0046), "Ja, das gehört
 * alles mir" follows and renews to exactly that list, as removing a device from it does.
 */
export function ConfirmWaysIn({
  accountId,
  children,
}: {
  readonly accountId: string;
  readonly children: ReactNode;
}) {
  const { color } = Theme.useTheme();
  const unreviewed = useAtomValue(KeysState.stands) === "unreviewed";
  const shown = useAtomValue(WaysInState.shown(accountId));
  const readAgain = useAtomRefresh(WaysInState.listed(accountId));
  const [removal, remove] = useAtom(WaysInState.remove(accountId), { mode: "promiseExit" });
  const state = useConfirmWaysIn();
  useAtomMount(KeysState.checkedHere(accountId));
  const unconfirmed = useAtomValue(WaysInState.unconfirmed(accountId));
  // `KeyUpkeep` mounts it, so a refresh runs it again.
  const renewAgain = useAtomRefresh(KeysState.reconciled(accountId));

  if (Option.isSome(unconfirmed)) {
    const { why: waits, byPasskey } = unconfirmed.value;

    return (
      <>
        <ConfirmSignIn
          accountId={accountId}
          purpose={byPasskey ? "renews" : "signs-in"}
          why={waits}
          onConfirmed={() => {
            renewAgain();
            readAgain();
          }}
        />
        {children}
      </>
    );
  }

  if (!unreviewed || !AsyncResult.isSuccess(shown) || shown.value.devicesOnly) {
    return children;
  }

  const { list, rows } = shown.value;

  if (!list.fresh) {
    return (
      <>
        <ConfirmSignIn accountId={accountId} purpose="removes" why={why} onConfirmed={readAgain} />
        {children}
      </>
    );
  }

  const keepAll = async () => {
    state.setSaid(Option.none());
    const choice = WaysIn.chosen(rows, new Set());

    const exit = await remove({
      list,
      choice,
      dropped: WaysIn.dropped(list, rows, choice),
      renew: true,
    });

    if (Exit.isSuccess(exit)) return;
    const refusal = refusalOf(exit.cause, false);

    // The list reads again after each try, and asks for the sign-in where it's too old by now.
    if (refusal._tag !== "NotFresh") state.setSaid(Option.some(refusal.text));
  };

  return (
    <>
      <Card padded title="Gehört das alles dir?">
        <Text variant="subhead">
          Kennst du ein Gerät, einen Passkey oder die Karte nicht, oder hattest du etwas davon schon
          entfernt? Dann entfern es hier.
        </Text>
      </Card>
      {children}
      {Option.match(state.said, {
        onNone: () => null,
        onSome: (text) => (
          <Alert announcement={text}>
            <Text variant="subhead" style={{ color: color.danger }}>
              {text}
            </Text>
          </Alert>
        ),
      })}
      <Button
        label="Ja, das gehört alles mir"
        block
        busy={removal.waiting || shown.waiting}
        onPress={() => void keepAll()}
      />
    </>
  );
}
