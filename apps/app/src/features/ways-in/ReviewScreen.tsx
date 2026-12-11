import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeyProblem, keyReasonOf } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { RemoveTick, WayRow, refusalOf, type Refusal } from "./WaysInUi.tsx";

/**
 * "Gerät entfernen": the step between "Entfernen" on a device and its removal. It shows the device
 * on top and every way in that would keep working, each with a tick, the ones the device added
 * first, and removes and renews in one call (ADR 0043). `?session=` names the device.
 */
export function ReviewScreen() {
  const account = KeysState.useAccountId();
  const { session } = useLocalSearchParams<{ readonly session?: string }>();

  return Option.match(Option.all({ accountId: account, session: Option.fromNullishOr(session) }), {
    onNone: () => <Redirect href="/notizbuch-schluessel" />,
    onSome: ({ accountId, session: removing }) => (
      <Review accountId={accountId} removing={removing} />
    ),
  });
}

/** What the done screen says: who holds the new key, what reconnects, whether the card went. */
interface Done {
  readonly name: string;
  readonly renewed: boolean;
  readonly keeps: ReadonlyArray<WaysIn.Row>;
  readonly reconnecting: ReadonlyArray<WaysIn.Passkey>;
  readonly cardRemoved: boolean;
}

/**
 * The step's own memory: the ticked rows by key, what the last refusal said, whether a fresh
 * sign-in is asked for, and the outcome once the removal went through.
 */
export function useReview() {
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());

  const [refusal, setRefusal] = useState(
    Option.none<Extract<Refusal, { readonly text: string }>>(),
  );

  const [confirming, setConfirming] = useState(false);
  const [done, setDone] = useState(Option.none<Done>());

  const tick = (key: string, checked: boolean) =>
    setTicks((now) => {
      const next = new Set(now);

      if (checked) next.add(key);
      else next.delete(key);

      return next;
    });

  return { ticks, tick, refusal, setRefusal, confirming, setConfirming, done, setDone };
}

function Review({
  accountId,
  removing,
}: {
  readonly accountId: string;
  readonly removing: string;
}) {
  const state = useReview();

  return Option.match(state.done, {
    onSome: (done) => <DoneView accountId={accountId} done={done} />,
    onNone: () => <Step accountId={accountId} removing={removing} state={state} />,
  });
}

function Step({
  accountId,
  removing,
  state,
}: {
  readonly accountId: string;
  readonly removing: string;
  readonly state: ReturnType<typeof useReview>;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const prepared = useAtomValue(WaysInState.prepared(accountId));
  const prepareAgain = useAtomRefresh(WaysInState.prepared(accountId));
  const shown = useAtomValue(WaysInState.shown(accountId));
  const readAgain = useAtomRefresh(WaysInState.listed(accountId));
  const ways = useAtomValue(KeysState.waysIn(accountId));
  const [removal, remove] = useAtom(WaysInState.remove(accountId), { mode: "promiseExit" });

  const back = () => router.replace("/notizbuch-schluessel");

  if (state.confirming) {
    return (
      <HeroScreen title="Gerät entfernen" subtitle="Kurz bestätigen" back="/notizbuch-schluessel">
        <ConfirmSignIn
          accountId={accountId}
          why="Bevor du ein Gerät entfernst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät deine anderen Wege in dein Notizbuch entfernen."
          onConfirmed={() => {
            state.setConfirming(false);
            // The new session replaced this one, so this device sends its wrapper again first.
            prepareAgain();
          }}
        />
      </HeroScreen>
    );
  }

  if (!AsyncResult.isSuccess(prepared) || !AsyncResult.isSuccess(shown)) {
    const failed = AsyncResult.isFailure(prepared) || AsyncResult.isFailure(shown);

    return (
      <HeroScreen title="Gerät entfernen" back="/notizbuch-schluessel">
        {failed ? (
          <Card padded>
            <KeyProblem reason={keyReasonOf(prepared)} />
            <Text variant="subhead" style={{ color: color.danger }}>
              Was dein Konto öffnet, zeigt nur der Server. Dafür braucht dein Gerät eine Verbindung.
            </Text>
            <Link label="Noch einmal" onPress={prepareAgain} />
          </Card>
        ) : null}
      </HeroScreen>
    );
  }

  const locked = prepared.value;
  const { list, rows } = shown.value;
  const lost = rows.devices.find((row) => row.session === removing && !row.current);

  if (lost === undefined) return <Redirect href="/notizbuch-schluessel" />;

  if (!list.fresh && !state.confirming) {
    return (
      <HeroScreen title="Gerät entfernen" subtitle="Kurz bestätigen" back="/notizbuch-schluessel">
        <ConfirmSignIn
          accountId={accountId}
          why="Bevor du ein Gerät entfernst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät deine anderen Wege in dein Notizbuch entfernen."
          onConfirmed={prepareAgain}
        />
      </HeroScreen>
    );
  }

  const removingSet = new Set([removing]);
  const all = [...rows.devices, ...rows.passkeys, ...Option.toArray(rows.card), ...rows.unknown];
  const present = new Set(all.map((row) => row.key));
  // Ticks stay only on rows that remain after the list changed.
  const ticks = new Set([...state.ticks].filter((key) => present.has(key)));
  const choice = WaysIn.chosen(rows, ticks, [removing]);
  const dropped = WaysIn.dropped(list, rows, choice);
  const reconnecting = new Set(WaysIn.reconnecting(rows, choice, dropped).map((row) => row.key));
  const others = all.filter((row) => row !== lost);
  const marked = others.filter((row) => WaysIn.marked(list, row, removingSet));
  const kept = others.filter((row) => !WaysIn.marked(list, row, removingSet));
  const mailbox = AsyncResult.isSuccess(ways) && ways.value.password;

  // A locked device can't renew, so it removes devices only.
  const tickable = (row: WaysIn.Row) =>
    row.kind === "device" ? !row.current : row.kind !== "unknown" && !locked;

  const detailOf = (row: WaysIn.Row) =>
    row.kind === "unknown"
      ? `${row.detail} · kommt danach nicht mehr in dein Notizbuch`
      : row.kind === "passkey" && reconnecting.has(row.key)
        ? [row.facts, "öffnet dein Notizbuch wieder, wenn du ihn hier einmal benutzt"]
            .filter((part) => part !== "")
            .join(" · ")
        : row.kind === "card"
          ? `${row.detail}\nLag sie als PDF oder Foto auf dem ${lost.title}? Dann entfern sie und erstell gleich eine neue.`
          : row.detail;

  const rowOf = (row: WaysIn.Row) => (
    <WayRow
      key={row.key}
      row={row}
      detail={detailOf(row)}
      trailing={
        tickable(row) ? (
          <RemoveTick
            row={row}
            checked={ticks.has(row.key)}
            onChange={(checked) => state.tick(row.key, checked)}
          />
        ) : null
      }
    />
  );

  const run = async () => {
    state.setRefusal(Option.none());
    const exit = await remove({ list, choice, dropped, renew: !locked });

    if (Exit.isSuccess(exit)) {
      return state.setDone(
        Option.some({
          name: lost.title,
          renewed: !locked,
          keeps: [...rows.devices, ...rows.passkeys, ...Option.toArray(rows.card)].filter(
            (row) =>
              row.wrappers.some((wrapper) => !dropped.has(wrapper)) &&
              !(row.kind === "device" && choice.sessions.has(row.session)),
          ),
          reconnecting: rows.passkeys.filter((row) => reconnecting.has(row.key)),
          cardRemoved: choice.card,
        }),
      );
    }

    const refusal = refusalOf(exit.cause);

    if (refusal._tag === "NotFresh") return state.setConfirming(true);

    if (refusal._tag === "Changed") readAgain();

    state.setRefusal(Option.some(refusal));
  };

  return (
    <HeroScreen
      title={`${lost.title} entfernen`}
      subtitle="Prüf, was weiter funktioniert"
      back="/notizbuch-schluessel"
    >
      <Card padded>
        <WayRow row={lost} struck detail={lost.detail} />
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Es wird abgemeldet. Wenn es sich innerhalb von 13 Monaten wieder verbindet, löscht es
          alles von deinem Konto. Bis dahin schützt es seine Displaysperre.
        </Text>
        <Text variant="headline">
          {locked
            ? "Dein Notizbuch bekommt einen neuen Schlüssel, sobald ein Gerät es öffnet. Passkeys und die Notfallkarte entfernst du, sobald dein Notizbuch hier offen ist."
            : "Dein Notizbuch bekommt einen neuen Schlüssel. Den bekommt nur, was du unten behältst."}
        </Text>
        {locked ? (
          <Button
            label="Notizbuch entsperren"
            kind="quiet"
            block
            onPress={() => router.push("/notizbuch-entsperren")}
          />
        ) : null}
      </Card>
      {Option.match(state.refusal, {
        onNone: () => null,
        onSome: ({ text }) => (
          <View style={[styles.notice, { backgroundColor: color.warningTint }]}>
            <Text variant="subhead" style={{ color: color.warning }}>
              {text}
            </Text>
          </View>
        ),
      })}
      {marked.length === 0 ? null : (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Text variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            {`Auf dem ${lost.title} verbunden`}
          </Text>
          <Text variant="subhead" style={{ color: color.warning }}>
            {locked
              ? "Entsperr dein Notizbuch hier, um diese Passkeys zu prüfen."
              : "Diese Passkeys öffnen dein Notizbuch erst wieder, wenn du sie hier einmal benutzt. Kennst du einen nicht, entfern ihn ganz."}
          </Text>
          <View>{marked.map(rowOf)}</View>
        </View>
      )}
      <Card padded title="Funktioniert weiter">
        <View>{kept.map(rowOf)}</View>
      </Card>
      <View style={styles.notes}>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {`Kann jemand das ${lost.title} entsperren, kann er auch die Passkeys darin benutzen. Lösch es dann aus der Ferne („Wo ist?“ bei Apple, „Mein Gerät finden“ bei Android).`}
        </Text>
        {mailbox ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {`Ist dein E-Mail-Postfach auf dem ${lost.title}, ändere dein E-Mail-Passwort.`}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        <Button
          label={WaysIn.removeLabel(
            lost.title,
            choice.sessions.size - 1 + choice.passkeys.size + Number(choice.card),
          )}
          kind="danger"
          block
          busy={removal.waiting}
          onPress={() => void run()}
        />
        <Button label="Abbrechen" kind="quiet" block onPress={back} />
      </View>
    </HeroScreen>
  );
}

function DoneView({ accountId, done }: { readonly accountId: string; readonly done: Done }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const [linking, link] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });
  const back = () => router.replace("/notizbuch-schluessel");

  return (
    <HeroScreen
      title="Erledigt"
      subtitle={`Das ${done.name} ist abgemeldet`}
      back="/notizbuch-schluessel"
    >
      <Card padded>
        <View style={styles.status}>
          <StatusSticker status="confirmed" size={32} />
          <View style={styles.grow}>
            <Text variant="title2" style={{ color: color.accent }}>
              Neuer Schlüssel
            </Text>
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              {done.renewed
                ? "Dein Notizbuch hat einen neuen Schlüssel. Ihn bekommt nur noch:"
                : "Dein Notizbuch bekommt einen neuen Schlüssel, sobald ein Gerät es öffnet."}
            </Text>
          </View>
        </View>
        {done.renewed ? (
          <View>
            {done.keeps.map((row) => (
              <WayRow key={row.key} row={row} />
            ))}
          </View>
        ) : null}
      </Card>
      {done.reconnecting.length === 0 ? null : (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Text variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            Passkey neu verbinden
          </Text>
          <Text variant="subhead" style={{ color: color.warning }}>
            {`Dein Passkey vom ${done.name} meldet dich weiter an. Dein Notizbuch öffnet er wieder, sobald du ihn hier einmal benutzt.`}
          </Text>
          <View>
            {done.reconnecting.map((row) => (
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
          <KeyProblem reason={keyReasonOf(linking)} />
        </View>
      )}
      {done.cardRemoved ? (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Text variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            Keine Notfallkarte mehr
          </Text>
          <Text variant="subhead" style={{ color: color.warning }}>
            Du hast sie entfernt. Erstell eine neue, damit du auch ohne dieses Gerät an dein
            Notizbuch kommst.
          </Text>
        </View>
      ) : null}
      <View style={styles.actions}>
        {done.cardRemoved ? (
          <Button label="Neue Notfallkarte erstellen" block onPress={back} />
        ) : null}
        <Button label="Fertig" kind={done.cardRemoved ? "quiet" : "filled"} block onPress={back} />
      </View>
    </HeroScreen>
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
  notice: { borderRadius: Tokens.radius.card, padding: Tokens.layout.cardPadding },
  notes: { gap: Tokens.space.sm, paddingHorizontal: Tokens.space.lg },
  actions: { gap: Tokens.space.md },
});
