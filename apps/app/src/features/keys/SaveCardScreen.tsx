import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { LeaveWarning } from "../../infra/device/LeaveWarning.tsx";
import { AuthShell } from "../../ui/AuthShell.tsx";
import { Form, Lead, PasskeyLead, ProblemText, reasonOf } from "../account/AccountForm.tsx";
import { AccountState } from "../account/AccountState.ts";
import { CardPdfButton, useCardPdf } from "./CardPdfButton.tsx";
import { CardCodeField } from "./CardCodeField.tsx";
import { CardCode, KeyProblemBox, keyReasonOf, newCardLead, signInCardLead } from "./KeysUi.tsx";
import { KeyStop } from "./KeyStop.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { SaveToPasswordManager } from "./PasswordManagerButtons.tsx";
import { useTypedCode } from "./RecoveryCodeScreen.tsx";

type Step = "card" | "passkey" | "read-back";

/**
 * Where the card step is. Only the card survives a restart (`KeysState.pendingCard`), so the
 * step starts at the card again.
 */
export function useCardStep() {
  return useState<Step>("card");
}

/**
 * "Deine Notfallkarte" after a sign-up without an address. The card is the account's way back, so
 * nothing skips this step. What follows is `NotebookKeys.afterSaved`: a passkey offer, then
 * typing the code back once (D97 Q7), which also signs in with it.
 */
export function SaveCardScreen({
  accountId,
  card,
  onLeft,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.PendingCard;
  /** On "Geräte und Schlüssel" itself: the student read that the card doesn't count any more. */
  readonly onLeft?: () => void;
}) {
  const [step, setStep] = useCardStep();
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => false);

  return (
    <AuthShell overTabs>
      {/* Only the tab's memory holds the card on a public computer. */}
      <LeaveWarning active={keepsNothing} />
      {step === "card" || card.replaced ? (
        <ShowCard accountId={accountId} card={card} onSaved={setStep} onLeft={onLeft} />
      ) : step === "passkey" ? (
        <OfferPasskey accountId={accountId} card={card} onLater={() => setStep("read-back")} />
      ) : (
        <ReadBack accountId={accountId} onShowAgain={() => setStep("card")} />
      )}
    </AuthShell>
  );
}

/**
 * The device couldn't keep or read the new account's card. The step waits with a retry rather
 * than letting the first start go on without the card.
 */
export function CardTrouble({ accountId }: { readonly accountId: string }) {
  const retry = useAtomSet(KeysState.retryCard(accountId));

  return (
    <AuthShell overTabs>
      <AuthHeading>Deine Notfallkarte</AuthHeading>
      <Lead>
        Dieses Gerät konnte deine Notfallkarte gerade nicht speichern oder lesen. Ohne sie geht es
        nicht weiter, denn sie ist der Weg zurück in dein Konto.
      </Lead>
      <Form>
        <Button kind="action" label="Noch einmal versuchen" block onPress={() => retry()} />
      </Form>
    </AuthShell>
  );
}

function ShowCard({
  accountId,
  card,
  onSaved,
  onLeft,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.PendingCard;
  readonly onLeft: (() => void) | undefined;
  readonly onSaved: (next: "passkey" | "read-back") => void;
}) {
  const { color } = Theme.useTheme();
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => false);
  const [sent, send] = useAtom(KeysState.saveCard(accountId), { mode: "promiseExit" });

  const [released, release] = useAtom(KeysState.cardSaved(accountId), {
    mode: "promiseExit",
  });

  const [passkey, withPasskey] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });
  const [left, leave] = useAtom(KeysState.leaveCard(accountId), { mode: "promiseExit" });
  const pdf = useCardPdf();
  const router = useRouter();
  const notFresh = Option.contains(keyReasonOf(sent), "not-fresh");

  // On a locked device the card opens nothing yet. It goes out once the notebook is open, and only the
  // server's word ends a card (`replaced`), so nothing here says that this one is worthless.
  const status = useAtomValue(KeysState.status(accountId));
  const locked = Option.contains(keyReasonOf(sent), "no-match") && NotebookKeys.locked(status);

  const leaveFor = (next: (() => void) | undefined) =>
    void leave(card).then((exit) => (Exit.isSuccess(exit) ? next?.() : undefined));

  const saved = async () => {
    const exit = await send();

    if (Exit.isFailure(exit)) return;

    const next = NotebookKeys.afterSaved(card, keepsNothing);

    if (next === "done") await release(card.text);
    else onSaved(next);
  };

  // Another card counts by now, perhaps an older one the student typed elsewhere, or none does. So
  // the page names the one code it knows about.
  if (card.replaced) {
    return (
      <>
        <AuthHeading>Deine Notfallkarte</AuthHeading>
        <Form>
          <CardCode text={card.text} />
          {/* Words cleared on 25.12.2026. */}
          <Text variant="subhead">
            Dieser Code gilt nicht mehr, etwa weil inzwischen eine andere Notfallkarte bestätigt
            oder diese hier entfernt wurde. Wirf nur den Zettel mit diesem Code weg.
          </Text>
          <Text variant="subhead">
            Kommt dir das seltsam vor, schau danach unter „Geräte und Schlüssel“ nach.
          </Text>
          <KeyProblemBox reason={keyReasonOf(left)} />
          <Button
            kind="action"
            label="Weiter"
            block
            busy={left.waiting}
            onPress={() => leaveFor(onLeft)}
          />
          {onLeft === undefined ? (
            <Link
              label="Geräte und Schlüssel"
              disabled={left.waiting}
              onPress={() => leaveFor(() => router.push("/notizbuch-schluessel"))}
            />
          ) : null}
        </Form>
      </>
    );
  }

  return (
    <>
      <AuthHeading>Deine Notfallkarte</AuthHeading>
      {/* A card-first sign-up's card is its account; any other opens the notebook. */}
      <Lead>{card.endsAtSaved ? newCardLead : signInCardLead}</Lead>
      <Form>
        <CardCode text={card.text} />
        <Text variant="subhead" style={[styles.center, { color: color.inkSoft }]}>
          Schreib ihn ab und heb ihn gut auf, zum Beispiel bei deinen Zeugnissen. Kein Screenshot:
          Fotos sieht jeder, der dein entsperrtes Gerät hat.
        </Text>
        {/* The browser's own question before a reload can't say this. Only a card-first sign-up's
            card is its new account's way in; a new card for an existing one loses its code. */}
        {keepsNothing ? (
          <Text variant="subhead" style={[styles.center, { color: color.danger }]}>
            {card.endsAtSaved
              ? "Auf diesem öffentlichen Computer gibt es diesen Code nur in diesem Tab. Lädst du die Seite neu oder schließt du den Tab, bevor du ihn aufgeschrieben hast, ist er weg. Eine Notfallkarte, die du vorher hattest, öffnet dein Notizbuch, bis du diese hier bestätigst."
              : "Auf diesem öffentlichen Computer gibt es die Karte nur in diesem Tab. Lädst du die Seite neu oder schließt du den Tab, bevor du sie aufgeschrieben hast, ist dein neues Konto verloren. Für ein neues brauchst du dann einen Zugangscode, der noch gilt."}
          </Text>
        ) : null}
        <KeyProblemBox
          reason={Option.filter(
            keyReasonOf(sent),
            (reason) => reason !== "not-fresh" && reason !== "no-match",
          )}
        />
        {locked ? <KeyStop accountId={accountId} reason={Option.some("locked")} /> : null}
        {/* A card-only account's stale sign-in signs in again with the card, which can fail too. */}
        <ProblemText reason={reasonOf(sent)} />
        {notFresh ? (
          // Only after a first send that failed, once the sign-in is stale, and only with a
          // passkey: a card-only account signs in again with this card.
          <>
            <Text variant="subhead">
              Bestätige kurz mit deinem Passkey, dann gilt deine Notfallkarte.
            </Text>
            <Button
              kind="secondary"
              label="Mit Passkey bestätigen"
              block
              busy={passkey.waiting}
              onPress={() =>
                void withPasskey().then((exit) => (Exit.isSuccess(exit) ? saved() : undefined))
              }
            />
            <ProblemText reason={reasonOf(passkey)} />
          </>
        ) : null}
        <KeyProblemBox reason={keyReasonOf(released)} />
        <SaveToPasswordManager text={card.text} />
        <CardPdfButton text={card.text} />
        {/* The student says so either way: a download the browser asked about may not have happened. */}
        <Button
          kind="action"
          label={pdf ? "Ich habe ihn gesichert" : "Ich habe ihn aufgeschrieben"}
          block
          busy={sent.waiting || released.waiting}
          onPress={() => void saved()}
        />
      </Form>
    </>
  );
}

function OfferPasskey({
  accountId,
  card,
  onLater,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.PendingCard;
  readonly onLater: () => void;
}) {
  const [added, addPasskey] = useAtom(KeysState.addPasskey(accountId), { mode: "promiseExit" });

  const [released, release] = useAtom(KeysState.cardSaved(accountId), {
    mode: "promiseExit",
  });

  // Only a passkey that opens the notebook spares the student the read-back.
  const add = async () => {
    const exit = await addPasskey();

    if (Exit.isSuccess(exit) && exit.value === "opens") await release(card.text);
  };

  if (Option.contains(AsyncResult.value(added), "signs-in-only")) {
    return (
      <>
        <AuthHeading>Schneller anmelden</AuthHeading>
        <Lead>
          Passkey gespeichert. Damit meldest du dich an. Dein Notizbuch kann er nicht öffnen,
          deshalb ist eine Notfallkarte wichtig.
        </Lead>
        <Form>
          <Button kind="action" label="Weiter" block onPress={onLater} />
        </Form>
      </>
    );
  }

  return (
    <>
      <AuthHeading>Schneller anmelden</AuthHeading>
      <Form>
        <PasskeyLead>
          Mit einem Passkey meldest du dich mit Face ID, deinem Fingerabdruck oder deinem Handy an.
        </PasskeyLead>
        <ProblemText reason={reasonOf(added)} />
        <KeyProblemBox reason={Option.orElse(keyReasonOf(added), () => keyReasonOf(released))} />
        <Button
          kind="action"
          label="Passkey anlegen"
          block
          busy={added.waiting || released.waiting}
          onPress={() => void add()}
        />
        <Button kind="secondary" label="Später" block onPress={onLater} />
      </Form>
    </>
  );
}

function ReadBack({
  accountId,
  onShowAgain,
}: {
  readonly accountId: string;
  readonly onShowAgain: () => void;
}) {
  return (
    <>
      <AuthHeading>Einmal abtippen</AuthHeading>
      <Lead>
        Tipp den Code von deiner Karte einmal ab. So weißt du, dass du ihn richtig aufgeschrieben
        hast und dass er dich anmeldet.
      </Lead>
      {/* Once the code checks out the device forgets the card, and the gate moves on. */}
      <Form>
        <ReadBackForm accountId={accountId} action={KeysState.readBack(accountId)} />
      </Form>
      <View style={styles.again}>
        <Link label="Code noch einmal zeigen" variant="subhead" onPress={onShowAgain} />
      </View>
    </>
  );
}

/**
 * The read-back's field and "Prüfen" (D97 Q7): `readBack` for the new account's card here,
 * `confirmCard` for a new card on "Geräte und Schlüssel". `onChecked` follows a code that checked out.
 */
export function ReadBackForm({
  accountId,
  action,
  onChecked,
}: {
  readonly accountId: string;
  readonly action: ReturnType<typeof KeysState.readBack>;
  readonly onChecked?: () => void;
}) {
  const [code, setCode] = useTypedCode(action);
  const [checked, check] = useAtom(action, { mode: "promiseExit" });
  const reason = keyReasonOf(checked);

  const submit = () => {
    if (checked.waiting) return;

    Keyboard.dismiss();
    void check(code).then((exit) => (Exit.isSuccess(exit) ? onChecked?.() : undefined));
  };

  return (
    <>
      <CardCodeField
        pill
        value={code}
        onChangeText={setCode}
        onSubmitEditing={submit}
        readOnly={checked.waiting}
        invalid={Option.isSome(reason) || checked.pipe(reasonOf, Option.isSome)}
      />
      <KeyStop accountId={accountId} reason={reason} />
      <ProblemText reason={reasonOf(checked)} />
      <Button
        kind="action"
        label="Prüfen"
        block
        busy={checked.waiting}
        disabled={code.trim() === ""}
        onPress={submit}
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { textAlign: "center" },
  again: { alignItems: "center", marginTop: Tokens.space.lg },
});
