import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";

import { useConfirm } from "../../ui/useConfirm.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { ReconnectPasskeys } from "./ReconnectPasskeys.tsx";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { RemoveLink, WayRow, refusalOf } from "./WaysInUi.tsx";

/**
 * The removal waiting for a fresh sign-in, what the last one said, and the passkeys that opened the
 * notebook before it, in this screen's memory only.
 */
export function useSectionsState() {
  const [waiting, setWaiting] = useState(false);
  const [said, setSaid] = useState(Option.none<string>());
  const [linked, setLinked] = useState<ReadonlyArray<WaysIn.Passkey>>([]);

  // The first list counts: a confirmation or a removal may take links away.
  const remember = (rows: WaysIn.Rows) =>
    setLinked((known) => (known.length > 0 ? known : WaysIn.linked(rows)));

  return { waiting, setWaiting, said, setSaid, linked, remember };
}

/** What the question before removing a passkey or the card says. */
const question = (row: WaysIn.Passkey | WaysIn.Card) =>
  row.kind === "passkey"
    ? [
        "Damit meldest du dich nicht mehr an, und dein Notizbuch bekommt einen neuen Schlüssel. Lösch den Passkey auch in deinem Passwort-Manager.",
      ]
    : [
        "Die Karte meldet dich nicht mehr an und öffnet dein Notizbuch nicht mehr. Dein Notizbuch bekommt einen neuen Schlüssel.",
      ];

/**
 * "Geräte und Schlüssel"'s list: Geräte, Passkeys and the Notfallkarte. Another device's
 * "Entfernen" opens the review step; a passkey's or the card's asks once and removes it with a
 * renewal of the key, which only a device whose notebook is open can make.
 */
export function WaysInSections({
  accountId,
  onCard,
}: {
  readonly accountId: string;
  /** "Notfallkarte erstellen", which the question offers when nothing else would open the notebook. */
  readonly onCard: () => void;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const confirm = useConfirm();
  const shown = useAtomValue(WaysInState.shown(accountId));
  const readAgain = useAtomRefresh(WaysInState.listed(accountId));
  const [removal, remove] = useAtom(WaysInState.remove(accountId), { mode: "promiseExit" });
  const [checking, check] = useAtom(WaysInState.check(accountId), { mode: "promiseExit" });
  const state = useSectionsState();

  if (AsyncResult.isFailure(shown)) {
    return (
      <Card padded>
        <Text variant="subhead" style={{ color: color.danger }}>
          Was dein Konto öffnet, zeigt nur der Server. Dafür braucht dein Gerät eine Verbindung.
        </Text>
        <Link label="Noch einmal" onPress={readAgain} />
      </Card>
    );
  }

  if (!AsyncResult.isSuccess(shown)) return null;
  const { list, rows, devicesOnly } = shown.value;

  const ask = async (row: WaysIn.Passkey | WaysIn.Card) => {
    const warning = WaysIn.removalWarning(Exit.getSuccess(await check()), row.key);

    const answer = await confirm.ask({
      title: `${row.title} entfernen?`,
      paragraphs: [...question(row), ...warning.paragraphs],
      proceed: "Entfernen",
      instead: warning.offerCard ? "Notfallkarte erstellen" : undefined,
    });

    if (answer === "instead") return onCard();

    if (answer !== "proceed") return;
    state.setSaid(Option.none());
    state.remember(rows);
    const choice = WaysIn.chosen(rows, new Set([row.key]));
    const dropped = WaysIn.dropped(list, rows, choice);
    const exit = await remove({ list, choice, dropped, renew: true });

    if (Exit.isSuccess(exit)) return;
    const refusal = refusalOf(exit.cause);

    if (refusal._tag === "NotFresh") return state.setWaiting(true);

    if (refusal._tag === "Changed") readAgain();

    state.setSaid(Option.some(refusal.text));
  };

  const removable = (row: WaysIn.Passkey | WaysIn.Card) =>
    devicesOnly ? null : (
      <RemoveLink
        row={row}
        busy={removal.waiting}
        // Not `busy` while it checks: a disabled link loses the focus the dialog returns.
        onPress={() => {
          if (!checking.waiting) void ask(row);
        }}
      />
    );

  return (
    <>
      <Card padded title="Geräte">
        <View>
          {rows.devices.map((row) => (
            <WayRow
              key={row.key}
              row={row}
              trailing={
                row.current ? null : (
                  <RemoveLink
                    row={row}
                    onPress={() =>
                      router.push({
                        pathname: "/geraet-entfernen",
                        params: { session: row.session },
                      })
                    }
                  />
                )
              }
            />
          ))}
        </View>
      </Card>
      {rows.passkeys.length + rows.unknown.length === 0 ? null : (
        <Card padded title="Passkeys">
          <View>
            {rows.passkeys.map((row) => (
              <WayRow key={row.key} row={row} trailing={removable(row)} />
            ))}
            {rows.unknown.map((row) => (
              <WayRow key={row.key} row={row} />
            ))}
          </View>
        </Card>
      )}
      {Option.match(rows.card, {
        onNone: () => null,
        onSome: (row) => (
          <Card padded title="Notfallkarte">
            <WayRow row={row} trailing={removable(row)} />
          </Card>
        ),
      })}
      {devicesOnly ? (
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Passkeys und die Notfallkarte entfernst du, sobald dein Notizbuch hier offen ist.
        </Text>
      ) : null}
      {state.waiting ? (
        <ConfirmSignIn
          accountId={accountId}
          why="Bevor du einen Weg in dein Notizbuch entfernst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät deine Passkeys oder deine Notfallkarte entfernen."
          onConfirmed={() => {
            state.setWaiting(false);
            // The new session replaced this one, so this device sends its wrapper again first.
            readAgain();
          }}
        />
      ) : null}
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
      <ReconnectPasskeys accountId={accountId} passkeys={state.linked} whose="Dein Passkey" />
      {confirm.dialog}
    </>
  );
}
