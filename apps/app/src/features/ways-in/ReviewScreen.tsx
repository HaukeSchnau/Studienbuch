import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as DateTime from "effect/DateTime";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeyProblem, keyReasonOf } from "../keys/KeysUi.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { ReconnectPasskeys } from "./ReconnectPasskeys.tsx";
import { WaysIn } from "./WaysIn.ts";
import { WaysInState } from "./WaysInState.ts";
import { RemoveTick, WayRow, changed, refusalOf, type Refusal, unlistedText } from "./WaysInUi.tsx";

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
  /** Nothing opens the notebook any more, so no new key comes. */
  readonly lockedOut: boolean;
}

const why =
  "Bevor du ein Gerät entfernst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät deine anderen Wege in dein Notizbuch entfernen.";

const capitalized = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * The step's own memory: the ticked rows by key, what the last refusal said, whether a fresh
 * sign-in is asked for, and the outcome once the removal went through.
 */
export function useReview() {
  const [ticks, setTicks] = useState<ReadonlySet<string>>(new Set());

  // With the time of the list it was shown over, so a newer read can tell a lost answer apart.
  const [refusal, setRefusal] = useState(
    Option.none<{
      readonly refusal: Extract<Refusal, { readonly text: string }>;
      readonly at: DateTime.Utc;
    }>(),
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

  return {
    ticks,
    tick,
    refusal,
    setRefusal,
    confirming,
    setConfirming,
    done,
    setDone,
  };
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
  const loss = NotebookKeys.lossHere(KeysState.useRisk());
  const shown = useAtomValue(WaysInState.shown(accountId));
  const readAgain = useAtomRefresh(WaysInState.listed(accountId));
  const ways = useAtomValue(KeysState.waysIn(accountId));
  const takesNew = useAtomValue(WaysInState.takesNew(accountId));
  const [removal, remove] = useAtom(WaysInState.remove(accountId), { mode: "promiseExit" });
  const [checking, check] = useAtom(WaysInState.check(accountId), { mode: "promiseExit" });
  const confirm = useConfirm();

  if (state.confirming) {
    return (
      <HeroScreen
        title="Gerät entfernen"
        subtitle="Kurz bestätigen"
        back="/notizbuch-schluessel"
        field
      >
        <ConfirmSignIn
          accountId={accountId}
          purpose="removes"
          why={why}
          onConfirmed={() => {
            state.setConfirming(false);
            // The new session replaced this one, so this device sends its wrapper again first.
            readAgain();
          }}
        />
      </HeroScreen>
    );
  }

  if (!AsyncResult.isSuccess(shown)) {
    return (
      <HeroScreen title="Gerät entfernen" back="/notizbuch-schluessel" field>
        {AsyncResult.isFailure(shown) ? (
          <Card padded>
            <KeyProblem
              reason={Option.filter(
                keyReasonOf(shown),
                (reason) => !NotebookKeys.isUnanswered(reason),
              )}
            />
            <Text variant="subhead" style={{ color: color.danger }}>
              {unlistedText(shown.cause)}
            </Text>
            <Link label="Noch einmal" onPress={readAgain} />
          </Card>
        ) : null}
      </HeroScreen>
    );
  }

  const { list, rows, devicesOnly, at } = shown.value;
  const lost = rows.devices.find((row) => row.session === removing && !row.current);

  // A removal whose answer was lost, or one from another device. Which, and what keeps the key, the
  // list says: the step doesn't claim an outcome it didn't see.
  if (lost === undefined) {
    return (
      <HeroScreen
        title="Gerät entfernen"
        subtitle="Diese Anmeldung ist beendet"
        back="/notizbuch-schluessel"
        field
      >
        <Card padded>
          <Text variant="subhead">
            Was jetzt noch in dein Notizbuch kommt, zeigt dir Geräte und Schlüssel.
          </Text>
          <Button label="Fertig" block onPress={() => router.replace("/notizbuch-schluessel")} />
        </Card>
      </HeroScreen>
    );
  }

  if (!list.fresh) {
    return (
      <HeroScreen
        title="Gerät entfernen"
        subtitle="Kurz bestätigen"
        back="/notizbuch-schluessel"
        field
      >
        <ConfirmSignIn accountId={accountId} purpose="removes" why={why} onConfirmed={readAgain} />
      </HeroScreen>
    );
  }

  const step = WaysIn.review(list, rows, removing, state.ticks, devicesOnly, loss);
  const lockedOut = devicesOnly && Option.isSome(step.last);
  const mailbox = AsyncResult.isSuccess(ways) && ways.value.password;
  const markedPasskeys = step.marked.some((row) => row.kind === "passkey");

  const tickable = (row: WaysIn.Row) =>
    row.kind === "device" ? !row.current : row.kind !== "unknown" && !devicesOnly;

  const detailOf = (row: WaysIn.Row) =>
    row.kind === "unknown" && !devicesOnly
      ? `${row.detail} · kommt danach nicht mehr in dein Notizbuch`
      : row.kind === "passkey" && step.reconnecting.has(row.key)
        ? [row.facts, "öffnet dein Notizbuch wieder, wenn du ihn hier einmal benutzt"]
            .filter((part) => part !== "")
            .join(" · ")
        : row.kind === "card"
          ? `${row.detail}\nLag sie als PDF oder Foto ${WaysIn.onDevice(lost.title)}? Dann entfern sie und erstell gleich eine neue.`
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
            checked={state.ticks.has(row.key)}
            onChange={(checked) => state.tick(row.key, checked)}
          />
        ) : null
      }
    />
  );

  /**
   * Whether to go on. The server takes a locked device's removal without comparing the list, so it
   * reads the list again first, in case the last other way into the notebook went since.
   */
  const checked = async () => {
    if (!devicesOnly) return true;
    const read = Exit.getSuccess(await check());

    if (Option.isNone(read)) {
      const answer = await confirm.ask({
        title: `${lost.title} entfernen?`,
        paragraphs: [WaysIn.unchecked("das andere Gerät")],
        proceed: "Entfernen",
      });

      return answer === "proceed";
    }

    const now = WaysIn.review(read.value.list, read.value.rows, removing, state.ticks, true, loss);

    if (Option.isSome(step.last) || Option.isNone(now.last)) return true;
    readAgain();
    state.setRefusal(Option.some({ refusal: changed, at }));

    return false;
  };

  const run = async () => {
    state.setRefusal(Option.none());

    if (!(await checked())) return;

    const outcome: Done = {
      name: lost.title,
      renewed: !devicesOnly,
      keeps: [...rows.devices, ...rows.passkeys, ...WaysIn.cards(rows)].filter(
        (row) =>
          row.wrappers.some((wrapper) => !step.dropped.has(wrapper)) &&
          !(row.kind === "device" && step.choice.sessions.has(row.session)),
      ),
      reconnecting: rows.passkeys.filter((row) => step.reconnecting.has(row.key)),
      cardRemoved: step.choice.card,
      lockedOut,
    };

    const exit = await remove({
      list,
      choice: step.choice,
      dropped: step.dropped,
      renew: !devicesOnly,
    });

    if (Exit.isSuccess(exit)) return state.setDone(Option.some(outcome));

    const refusal = refusalOf(exit.cause, takesNew);

    if (refusal._tag === "NotFresh") return state.setConfirming(true);

    if (refusal._tag === "Changed") readAgain();

    state.setRefusal(Option.some({ refusal, at }));
  };

  const removeButton = (
    <Button
      label={WaysIn.removeLabel(lost.title, step.others)}
      kind="danger"
      block
      busy={removal.waiting || shown.waiting || checking.waiting}
      onPress={() => void run()}
    />
  );

  const cancelButton = (
    <Button
      label="Abbrechen"
      kind={lockedOut ? "filled" : "quiet"}
      block
      onPress={() => router.replace("/notizbuch-schluessel")}
    />
  );

  return (
    <HeroScreen
      title={`${lost.title} entfernen`}
      subtitle="Prüf, was weiter funktioniert"
      back="/notizbuch-schluessel"
      field
    >
      <Card padded>
        <WayRow row={lost} struck />
        {/* Words approved by the legal thread on 25.12.2026. */}
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {`${capitalized(WaysIn.theDevice(lost.title))} wird abgemeldet. Wenn es sich innerhalb von 13 Monaten wieder verbindet, löscht es die Kopie deiner Einträge darauf. Bis dahin kommt jeder an deine Einträge darauf, der es entsperren kann.`}
        </Text>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {`Was ${WaysIn.theDevice(lost.title)} noch nicht übertragen hat, geht dabei verloren.`}
        </Text>
        {lockedOut ? null : (
          <Text variant="headline">
            {devicesOnly
              ? "Dein Notizbuch bekommt einen neuen Schlüssel, sobald ein Gerät es öffnet. Passkeys und die Notfallkarte entfernst du, sobald dein Notizbuch hier offen ist."
              : "Dein Notizbuch bekommt einen neuen Schlüssel. Den bekommt nur, was du unten behältst."}
          </Text>
        )}
        {Option.match(step.last, {
          onNone: () => null,
          onSome: (text) => (
            <>
              <Text variant="headline" style={{ color: color.warning }}>
                {text}
              </Text>
              {devicesOnly || !takesNew ? null : (
                <Button
                  label="Notfallkarte erstellen"
                  kind="quiet"
                  block
                  onPress={() => router.replace("/notizbuch-schluessel")}
                />
              )}
            </>
          ),
        })}
        {devicesOnly ? (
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
        onSome: ({ refusal, at: shownAt }) => {
          // A newer read that still lists the device is all the step knows of a lost answer.
          const text =
            refusal._tag === "Lost" && DateTime.isGreaterThan(at, shownAt)
              ? `${capitalized(WaysIn.theDevice(lost.title))} ist noch angemeldet. Versuch es noch einmal.`
              : refusal.text;

          return (
            <Alert
              announcement={text}
              style={[styles.notice, { backgroundColor: color.warningTint }]}
            >
              <Text variant="subhead" style={{ color: color.warning }}>
                {text}
              </Text>
            </Alert>
          );
        },
      })}
      {step.marked.length === 0 ? null : (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Heading variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            {`${capitalized(WaysIn.onDevice(lost.title))} verbunden`}
          </Heading>
          <Text variant="subhead" style={{ color: color.warning }}>
            {devicesOnly
              ? "Entsperr dein Notizbuch hier, um diese Wege in dein Notizbuch zu prüfen."
              : markedPasskeys
                ? "Diese Passkeys öffnen dein Notizbuch erst wieder, wenn du sie hier einmal benutzt. Kennst du einen nicht, entfern ihn ganz."
                : "Prüf, ob du sie kennst. Kennst du einen nicht, entfern ihn."}
          </Text>
          <View>{step.marked.map(rowOf)}</View>
        </View>
      )}
      <Card padded title="Funktioniert weiter">
        <View>{step.kept.map(rowOf)}</View>
      </Card>
      <View style={styles.notes}>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {`Kann jemand ${WaysIn.theDevice(lost.title)} entsperren, kann er auch die Passkeys darin benutzen. Lösch es dann aus der Ferne („Wo ist?“ bei Apple, „Mein Gerät finden“ bei Android).`}
        </Text>
        {mailbox ? (
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            {`Ist dein E-Mail-Postfach ${WaysIn.onDevice(lost.title)}, ändere dein E-Mail-Passwort.`}
          </Text>
        ) : null}
      </View>
      <View style={styles.actions}>
        {lockedOut ? cancelButton : removeButton}
        {lockedOut ? removeButton : cancelButton}
      </View>
      {confirm.dialog}
    </HeroScreen>
  );
}

function DoneView({ accountId, done }: { readonly accountId: string; readonly done: Done }) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const back = () => router.replace("/notizbuch-schluessel");

  return (
    <HeroScreen
      title="Erledigt"
      subtitle={`${capitalized(WaysIn.theDevice(done.name))} ist abgemeldet`}
      back="/notizbuch-schluessel"
    >
      {done.lockedOut ? null : (
        <Card padded>
          <View style={styles.status}>
            <StatusSticker status="confirmed" size={32} />
            <View style={styles.grow}>
              <Heading variant="title2" style={{ color: color.accent }}>
                Neuer Schlüssel
              </Heading>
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
      )}
      <ReconnectPasskeys
        accountId={accountId}
        passkeys={done.reconnecting}
        dropped
        whose={`Dein Passkey ${WaysIn.fromDevice(done.name)}`}
      />
      {done.cardRemoved ? (
        <View style={[styles.marked, { backgroundColor: color.warningTint }]}>
          <Heading variant="title2" style={{ color: color.warning }} accessibilityRole="header">
            Keine Notfallkarte mehr
          </Heading>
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
