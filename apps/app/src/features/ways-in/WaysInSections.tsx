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
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { ReconnectPasskeys, type useOpenedBefore } from "./ReconnectPasskeys.tsx";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { RemoveLink, WayRow, refusalOf, unlistedText } from "./WaysInUi.tsx";

/** The removal waiting for a fresh sign-in, and what the last one said. */
export function useSectionsState() {
  const [waiting, setWaiting] = useState(false);
  const [said, setSaid] = useState(Option.none<string>());

  return { waiting, setWaiting, said, setSaid };
}

/** What the question before removing a passkey or the card says. */
const question = (row: WaysIn.Passkey | WaysIn.Card, waits: boolean) =>
  row.kind === "passkey"
    ? [
        "Damit meldest du dich nicht mehr an, und dein Notizbuch bekommt einen neuen Schlüssel. Lösch den Passkey auch in deinem Passwort-Manager.",
      ]
    : [
        row.confirmed
          ? "Die Karte meldet dich nicht mehr an und öffnet dein Notizbuch nicht mehr. Dein Notizbuch bekommt einen neuen Schlüssel."
          : "Ihr Code öffnet dein Notizbuch dann nicht mehr. Dein Notizbuch bekommt einen neuen Schlüssel.",
        ...(row.confirmed && waits
          ? ["Auch die neue Notfallkarte, die du noch nicht bestätigt hast, gilt dann nicht mehr."]
          : []),
      ];

/**
 * "Geräte und Schlüssel"'s list: Geräte, Passkeys and the Notfallkarte. Another device's
 * "Entfernen" opens the review step; a passkey's or the card's asks once and removes it with a
 * renewal of the key, which only a device whose notebook is open can make.
 */
export function WaysInSections({
  accountId,
  opened,
  asksAbove,
  onCard,
}: {
  readonly accountId: string;
  readonly opened: ReturnType<typeof useOpenedBefore>;
  /** The page speaks about the passkey above (`LinkPasskey`), so the list doesn't ask as well. */
  readonly asksAbove: boolean;
  /**
   * "Notfallkarte erstellen", which the question offers when nothing else would open the notebook.
   * None while the server takes no card.
   */
  readonly onCard: (() => void) | undefined;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const confirm = useConfirm();
  const shown = useAtomValue(WaysInState.shown(accountId));
  const readAgain = useAtomRefresh(WaysInState.listed(accountId));
  const [removal, remove] = useAtom(WaysInState.remove(accountId), { mode: "promiseExit" });
  const [checking, check] = useAtom(WaysInState.check(accountId), { mode: "promiseExit" });
  const state = useSectionsState();
  const loss = NotebookKeys.lossHere(KeysState.useRisk());

  if (AsyncResult.isFailure(shown)) {
    return (
      <Card padded>
        <Text variant="subhead" style={{ color: color.danger }}>
          {unlistedText(shown.cause)}
        </Text>
        <Link label="Noch einmal" onPress={readAgain} />
      </Card>
    );
  }

  if (!AsyncResult.isSuccess(shown)) return null;
  const { list, rows, devicesOnly } = shown.value;

  const ask = async (row: WaysIn.Passkey | WaysIn.Card) => {
    const warning = WaysIn.removalWarning(Exit.getSuccess(await check()), row.key, loss);

    const answer = await confirm.ask({
      title: `${row.title} entfernen?`,
      paragraphs: [...question(row, Option.isSome(rows.waiting)), ...warning.paragraphs],
      proceed: "Entfernen",
      instead: warning.offerCard && onCard !== undefined ? "Notfallkarte erstellen" : undefined,
    });

    if (answer === "instead") return onCard?.();

    if (answer !== "proceed") return;
    state.setSaid(Option.none());
    opened.remember(rows);
    const choice = WaysIn.chosen(rows, new Set([row.key]));
    const dropped = WaysIn.dropped(list, rows, choice);
    const exit = await remove({ list, choice, dropped, renew: true });

    if (Exit.isSuccess(exit)) return;
    const refusal = refusalOf(exit.cause, onCard !== undefined);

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
      {WaysIn.cards(rows).length === 0 ? null : (
        <Card padded title="Notfallkarte">
          <View>
            {WaysIn.cards(rows).map((row) => (
              <WayRow key={row.key} row={row} trailing={removable(row)} />
            ))}
          </View>
          {Option.isSome(rows.waiting) ? (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              Öffne Studienbuch auf dem Gerät, auf dem du die neue Karte erstellt hast, und
              bestätige sie dort. Hast du den Code nicht mehr? Dann entfern sie und erstell eine
              neue.
            </Text>
          ) : null}
        </Card>
      )}
      {devicesOnly ? (
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Passkeys und die Notfallkarte entfernst du, sobald dein Notizbuch hier offen ist.
        </Text>
      ) : null}
      {state.waiting ? (
        <ConfirmSignIn
          accountId={accountId}
          purpose="removes"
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
      {asksAbove ? null : (
        <ReconnectPasskeys accountId={accountId} passkeys={opened.passkeys} whose="Dein Passkey" />
      )}
      {confirm.dialog}
    </>
  );
}
