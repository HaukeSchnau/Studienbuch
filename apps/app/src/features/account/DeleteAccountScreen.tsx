import { RegistryContext, useAtom, useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { HoldButton } from "@stu/ui/HoldButton";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Redirect } from "expo-router";
import { use, useState } from "react";
import { StyleSheet, View } from "react-native";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { AppLifecycle } from "../../infra/lifecycle/AppLifecycle.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { useWhileShown } from "../../ui/useWhileShown.ts";
import { EntriesRow } from "../export/EntriesRow.tsx";
import { LackingPhotos } from "../export/LackingPhotos.tsx";
import { EntriesState } from "../export/EntriesState.ts";
import { ConfirmSignInHere } from "../keys/ConfirmSignIn.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { AccountState } from "./AccountState.ts";
import { Deletion } from "./Deletion.ts";

/**
 * "Konto löschen", behind Profil: what goes, the entries as a file first, and a button that has to be
 * held, or pressed for a question. A sign-in older than `Keys.freshSignInMinutes` is renewed in the
 * button's place. Once the account is gone, the gates lead to the start.
 */
export function DeleteAccountScreen() {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => <Redirect href="/" />,
    onSome: (accountId) => <DeleteAccount accountId={accountId} />,
  });
}

/** Whether the deletion waits for a fresh sign-in, in this screen's memory only. */
export function useWaitingForSignIn() {
  return useState(false);
}

/** A refused deletion's reason. A device that can't run the account flows has none to show. */
const isProblem = Schema.is(Deletion.Problem);

const reasonOf = (error: { readonly _tag: string }): Option.Option<Deletion.Reason> =>
  isProblem(error) ? Option.some(error.reason) : Option.none();

const gone =
  "Dein Konto, dein Notizbuch und alle Wege hinein sind dann weg. Niemand kann sie zurückholen, auch Studienbuch nicht.";

function DeleteAccount({ accountId }: { readonly accountId: string }) {
  const registry = use(RegistryContext);
  const confirm = useConfirm();
  const haptic = useHaptics();
  const [waiting, setWaiting] = useWaitingForSignIn();
  const whileShown = useWhileShown();
  const [deleted, deleteAccount] = useAtom(AccountState.deleteAccount, { mode: "promiseExit" });
  const lifecycle = AsyncResult.value(useAtomValue(AppLifecycle.state));
  const offline = Option.exists(lifecycle, (state) => !state.online);
  const ended = AccountState.useAccess() === "ended";
  const problem = useAtomValue(AccountState.deletionProblem);
  const reader = useAtomValue(screenReaderOn);
  // The file is made of what the button deletes, with photos that may still come from the server. Its
  // print sheet also comes over the button while the finger may rest on it.
  const making = useAtomValue(EntriesState.making(accountId));

  const away: Option.Option<Deletion.Reason> = ended
    ? Option.some("signed-out")
    : offline
      ? Option.some("offline")
      : Option.none();

  // Why there is nothing to hold or press. A deletion under way keeps its button, which says so.
  const blocked = Option.filter(problem, Deletion.isFinal).pipe(
    Option.orElse(() => (deleted.waiting ? Option.none() : away)),
  );

  // The server deleted it already, and only this device's copy is left.
  const isGone = Option.exists(blocked, (reason) => reason !== "demo" && Deletion.isFinal(reason));

  const run = async () => {
    // The student can start the file while they sign in again. The button then stands there and waits.
    if (registry.get(EntriesState.making(accountId))) return;

    const exit = await deleteAccount();

    const stale =
      Exit.isFailure(exit) &&
      Cause.findErrorOption(exit.cause).pipe(
        Option.flatMap(reasonOf),
        Option.contains("not-fresh"),
      );

    if (stale) setWaiting(true);
  };

  const press = async () => {
    const answer = await confirm.ask({
      title: "Konto endgültig löschen?",
      paragraphs: [gone],
      proceed: "Endgültig löschen",
    });

    if (answer === "proceed") await run();
  };

  return (
    <HeroScreen title="Konto löschen" back="/profil" bar={{}} field>
      {isGone ? <LackingPhotos accountId={accountId} last /> : <What accountId={accountId} />}
      {waiting ? (
        <ConfirmSignInHere
          accountId={accountId}
          purpose="deletes"
          why="Bevor du dein Konto löschst, meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät dein Konto löschen."
          onConfirmed={whileShown(() => {
            setWaiting(false);
            void run();
          })}
          onCancel={() => setWaiting(false)}
        />
      ) : (
        Option.match(blocked, {
          onSome: (reason) => <Sentence reason={reason} />,
          onNone: () => (
            <View style={styles.actions}>
              <HoldButton
                label="Zum Löschen halten"
                holdingLabel="Weiter halten …"
                hint="Du kannst nicht halten? Tipp kurz, dann fragen wir noch einmal nach."
                busy={deleted.waiting}
                waits={making}
                onlyAsks={reader}
                onTake={() => haptic("light")}
                onHeld={() => {
                  haptic("firm");
                  void run();
                }}
                onAsk={press}
              />
              {Option.match(
                Option.filter(problem, (found) => found !== "not-fresh"),
                { onNone: () => null, onSome: (reason) => <Sentence reason={reason} /> },
              )}
            </View>
          ),
        })
      )}
      {confirm.dialog}
    </HeroScreen>
  );
}

/** What goes and what stays, and the way to keep the entries. */
function What({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();

  return (
    <>
      <View style={styles.text}>
        <Text weight="bold">Das lässt sich nicht rückgängig machen. {gone}</Text>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Wir löschen dein Konto mit allem, was dazugehört: deine Hausaufgaben und dein ganzes
          Notizbuch, deine Passkeys und deine Notfallkarten. Eine Notfallkarte öffnet danach nichts
          mehr.
        </Text>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          Auf diesem Gerät ist danach alles weg. Geräte, die bei der Löschung noch angemeldet sind,
          löschen ihre Kopie, wenn sie sich innerhalb von 13 Monaten wieder verbinden. Auf anderen
          Geräten können deine Einträge bleiben, bis du dort die App oder die Websitedaten löschst.
          In unseren Datensicherungen bleiben deine Daten noch bis zu 35 Tage, deine Einträge nur
          verschlüsselt.
        </Text>
      </View>
      <EntriesRow accountId={accountId} title="Einträge vorher sichern" />
    </>
  );
}

/** Why the account can't be deleted, or wasn't. */
function Sentence({ reason }: { readonly reason: Deletion.Reason }) {
  const { color } = Theme.useTheme();
  const text = Deletion.sentence[reason];

  return (
    <Alert announcement={text}>
      <Text weight="bold" style={{ color: color.danger }}>
        {text}
      </Text>
    </Alert>
  );
}

const styles = StyleSheet.create({
  text: { gap: Tokens.space.md },
  actions: { gap: Tokens.space.md },
});
