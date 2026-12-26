import { RegistryContext, useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { OnPaper } from "@stu/ui/OnPaper";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import { use, useEffect, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { LeaveWarning } from "../../infra/device/LeaveWarning.tsx";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { passwordManager } from "../../infra/password-manager/platform.ts";
import { KeyRing } from "../../ui/KeyRing.tsx";
import { Opened, Scene, SceneBody, SkyText } from "../../ui/Scene.tsx";
import { Stamp } from "../../ui/Stamp.tsx";
import { StickerChoice } from "../../ui/StickerChoice.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { OwnWayBack } from "../../ui/navigation/OwnWayBack.tsx";
import { Walk } from "../../ui/Walk.ts";
import { WayArt } from "../../ui/WayArt.ts";
import { ProblemBox, ProblemText, reasonOf, Sheet, SkyLink } from "../account/AccountForm.tsx";
import { AccountState } from "../account/AccountState.ts";
import { CardPdfButton, useCardPdf } from "./CardPdfButton.tsx";
import { CardCodeField } from "./CardCodeField.tsx";
import { CardCode, KeyProblemBox, keyReasonOf } from "./KeysUi.tsx";
import { KeyStop } from "./KeyStop.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { FetchFromPasswordManager, SaveToPasswordManager } from "./PasswordManagerButtons.tsx";
import { TurningCard } from "./TurningCard.tsx";
import { TypedCard } from "./RecoveryCard.tsx";
import { useTypedCode } from "./RecoveryCodeScreen.tsx";

type Step = "card" | "passkey" | "read-back";

/**
 * Where the card step is. Only the card survives a restart (`KeysState.pendingCard`), so the
 * step starts at the card again.
 */
export function useCardStep() {
  return useState<Step>("card");
}

const typingBack = Atom.make(false).pipe(Atom.keepAlive);

/** How long the stamp on a card whose code checked out stays, in ms. */
const stamped = 900;

/**
 * The card the first start's step shows. The device forgets a card in the moment its read-back checked
 * out; the step then keeps it a little longer, `passed`, for the stamp.
 */
export function useStepCard(card: Option.Option<NotebookKeys.PendingCard>) {
  const registry = use(RegistryContext);
  const [last, setLast] = useState(card);
  const [passed, setPassed] = useState(false);
  const { gets } = Walk.useGetting();

  if (Option.isSome(card) && last !== card) setLast(card);

  // A card that comes back, as after a failed read, was never checked.
  if (Option.isSome(card) && passed) setPassed(false);

  if (Option.isNone(card) && Option.isSome(last) && !passed) {
    if (registry.get(typingBack)) setPassed(true);
    else setLast(card);
  }

  const goOn = useStableCallback(() => {
    setPassed(false);
    setLast(Option.none());
    gets(WayArt.card, "name");
  });

  useEffect(() => {
    if (!passed) return;

    const timer = setTimeout(goOn, stamped);

    return () => clearTimeout(timer);
  }, [passed, goOn]);

  return { card: passed ? last : card, passed };
}

/** Says for as long as the caller is mounted that the student types the code back. */
export function useTypingBack() {
  const set = useAtomSet(typingBack);

  useEffect(() => {
    set(true);

    return () => set(false);
  }, [set]);
}

/** Whether the student comes back to the card they saw before, which then doesn't come out again. */
export function useCardSeen() {
  return useState(false);
}

/** The way to keep the card that is picked, with its sentence and what the student then says. */
export function useKeeping() {
  return useState<Keeping>("paper");
}

type Keeping = "paper" | "pdf" | "manager";

// Legal's sentences, word for word (25.12.2026).
const keeping: Record<
  Keeping,
  { readonly label: string; readonly art: string; readonly how: string; readonly done: string }
> = {
  paper: {
    label: "Abschreiben",
    art: WayArt.pencil,
    how: "Leg den Zettel zu deinen Zeugnissen. Kein Screenshot: Fotos sieht jeder, der dein entsperrtes Gerät hat.",
    done: "Ich habe ihn aufgeschrieben",
  },
  pdf: {
    label: "PDF",
    art: WayArt.sheet,
    how: "Druck das PDF aus und leg es zu deinen Zeugnissen. Lösch danach die Datei, und lad sie nicht in die Cloud.",
    done: "Ich habe ihn gesichert",
  },
  manager: {
    label: "Passwörter",
    art: WayArt.safe,
    how: "Dein Passwortmanager kann den Code beim Anmelden ausfüllen. Das hilft nur, wenn du ihn auch ohne dieses Gerät öffnen kannst.",
    done: "Ich habe ihn gesichert",
  },
};

/**
 * "Deine Notfallkarte" after a sign-up without an address. The card is the account's way back, so
 * nothing skips this step. What follows is `NotebookKeys.afterSaved`: a passkey offer, then
 * typing the code back once (D97 Q7), which also signs in with it.
 */
export function SaveCardScreen({
  accountId,
  card,
  passed,
  onLeft,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.PendingCard;
  /** Its read-back checked out, and the step shows that before it goes on. */
  readonly passed: boolean;
  /** On "Geräte und Schlüssel" itself: the student read that the card doesn't count any more. */
  readonly onLeft?: () => void;
}) {
  const [step, setStep] = useCardStep();
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => false);

  const [seen, setSeen] = useCardSeen();

  return (
    <>
      {/* Only the tab's memory holds the card on a public computer. */}
      <LeaveWarning active={keepsNothing} />
      {step === "card" || card.replaced ? (
        <ShowCard accountId={accountId} card={card} seen={seen} onSaved={setStep} onLeft={onLeft} />
      ) : step === "passkey" ? (
        <OfferPasskey accountId={accountId} card={card} onLater={() => setStep("read-back")} />
      ) : (
        <ReadBack
          accountId={accountId}
          passed={passed}
          onShowAgain={() => {
            setSeen(true);
            setStep("card");
          }}
        />
      )}
    </>
  );
}

/**
 * The device couldn't keep or read the new account's card. The step waits with a retry rather
 * than letting the first start go on without the card.
 */
export function CardTrouble({ accountId }: { readonly accountId: string }) {
  const retry = useAtomSet(KeysState.retryCard(accountId));

  return (
    <Scene
      step="card"
      title="Deine Notfallkarte"
      action={<Button large block label="Noch einmal versuchen" onPress={() => retry()} />}
    >
      <SceneBody>
        <Sheet>
          <Text>
            Dieses Gerät konnte deine Notfallkarte gerade nicht speichern oder lesen. Ohne sie geht
            es nicht weiter, denn sie ist der Weg zurück in dein Konto.
          </Text>
        </Sheet>
      </SceneBody>
    </Scene>
  );
}

function ShowCard({
  accountId,
  card,
  seen,
  onSaved,
  onLeft,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.PendingCard;
  readonly seen: boolean;
  readonly onLeft: (() => void) | undefined;
  readonly onSaved: (next: "passkey" | "read-back") => void;
}) {
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => false);
  const haptic = useHaptics();
  const [picked, pick] = useKeeping();
  const ways = useAtomValue(KeysState.waysIn(accountId));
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
  // server's word ends a card (`replaced`), so nothing here says that this one is worthless. A status
  // without an answer doesn't take the way on.
  const status = useAtomValue(KeysState.status(accountId));

  const locked =
    Option.contains(keyReasonOf(sent), "no-match") &&
    !Option.contains(NotebookKeys.unlocked(status), true);

  // The account's renewed key reaches this device only once the student unlocks here.
  const behind =
    Option.contains(KeysState.useHeld(accountId), "keys-behind") &&
    Option.contains(keyReasonOf(sent), "renewal-due");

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
      <Scene
        // "Geräte und Schlüssel" brings its own main landmark, and a header on iOS.
        inMain={onLeft !== undefined}
        step="card"
        title="Deine Notfallkarte"
        problem={<KeyProblemBox reason={keyReasonOf(left)} />}
        action={
          <Button large block label="Weiter" busy={left.waiting} onPress={() => leaveFor(onLeft)} />
        }
      >
        <SceneBody>
          <Sheet>
            <CardCode text={card.text} />
            {/* Words cleared on 25.12.2026. */}
            <Text>
              Dieser Code gilt nicht mehr, etwa weil inzwischen eine andere Notfallkarte bestätigt
              oder diese hier entfernt wurde. Wirf nur den Zettel mit diesem Code weg.
            </Text>
            <Text>Kommt dir das seltsam vor, schau danach unter „Geräte und Schlüssel“ nach.</Text>
          </Sheet>
          {onLeft === undefined ? (
            <View style={styles.centred}>
              <SkyLink
                label="Geräte und Schlüssel"
                disabled={left.waiting}
                onPress={() => leaveFor(() => router.push("/notizbuch-schluessel"))}
              />
            </View>
          ) : (
            <OwnWayBack />
          )}
        </SceneBody>
      </Scene>
    );
  }

  // A way this device doesn't have isn't shown, and a single one needs no choice.
  const offered: ReadonlyArray<Keeping> = [
    "paper",
    ...(pdf ? (["pdf"] as const) : []),
    ...(Option.isSome(passwordManager) ? (["manager"] as const) : []),
  ];

  const way = keeping[picked];

  // Until the server says that this account's card signs in, the card promises only what holds for
  // every account.
  const signsIn = !card.endsAtSaved || Option.exists(AsyncResult.value(ways), (each) => each.card);

  return (
    <Scene
      step="card"
      title="Deine Notfallkarte"
      lead="Handy weg? Mit ihr kommst du wieder an deine Einträge."
      problem={
        <>
          <KeyProblemBox
            reason={Option.filter(
              keyReasonOf(sent),
              (reason) => !behind && reason !== "not-fresh" && reason !== "no-match",
            )}
          />
          {locked || behind ? (
            <KeyStop accountId={accountId} reason={Option.some("locked")} />
          ) : null}
          {/* A card-only account's stale sign-in signs in again with the card, which can fail too. */}
          <ProblemText reason={reasonOf(sent)} />
          {notFresh ? (
            // Only after a first send that failed, once the sign-in is stale, and only with a
            // passkey: a card-only account signs in again with this card.
            <View style={styles.confirm}>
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
            </View>
          ) : null}
          <KeyProblemBox reason={keyReasonOf(released)} />
        </>
      }
      action={
        <Button
          large
          block
          label={way.done}
          busy={sent.waiting || released.waiting}
          onPress={() => void saved()}
        />
      }
    >
      <View style={styles.body}>
        <TurningCard text={card.text} opens={signsIn ? "account" : "notebook"} seen={seen} />
        {offered.length === 1 ? null : (
          <StickerChoice
            label="Wie hebst du den Code auf?"
            options={offered.map((value) => ({ value, ...keeping[value] }))}
            value={picked}
            onChange={(next) => {
              if (next === picked) return;

              haptic("tick");
              pick(next);
            }}
          />
        )}
        <SkyText style={styles.center}>{way.how}</SkyText>
        {picked === "pdf" ? (
          <Opened>
            <OnPaper>
              <CardPdfButton text={card.text} />
            </OnPaper>
          </Opened>
        ) : null}
        {picked === "manager" ? (
          <Opened>
            <Paper>
              <SaveToPasswordManager text={card.text} />
            </Paper>
          </Opened>
        ) : null}
        {/* The browser's own question before a reload can't say this. Only a card-first sign-up's
            card is its new account's way in; a new card for an existing one loses its code. */}
        {keepsNothing ? (
          <ProblemBox>
            {card.endsAtSaved
              ? "Auf diesem öffentlichen Computer gibt es diesen Code nur in diesem Tab. Lädst du die Seite neu oder schließt du den Tab, bevor du ihn aufgeschrieben hast, ist er weg. Eine Notfallkarte, die du vorher hattest, öffnet dein Notizbuch, bis du diese hier bestätigst."
              : "Auf diesem öffentlichen Computer gibt es die Karte nur in diesem Tab. Lädst du die Seite neu oder schließt du den Tab, bevor du sie aufgeschrieben hast, ist dein neues Konto verloren. Für ein neues brauchst du dann einen Zugangscode, der noch gilt."}
          </ProblemBox>
        ) : null}
      </View>
    </Scene>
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
      <Scene
        step="card"
        title="Schneller anmelden"
        action={<Button large block label="Weiter" onPress={onLater} />}
      >
        <SceneBody>
          <KeyRing />
          <Sheet>
            <Text>
              Passkey gespeichert. Damit meldest du dich an. Dein Notizbuch kann er nicht öffnen,
              deshalb ist eine Notfallkarte wichtig.
            </Text>
          </Sheet>
        </SceneBody>
      </Scene>
    );
  }

  return (
    <Scene
      step="card"
      title="Schneller anmelden"
      problem={
        <>
          <ProblemText reason={reasonOf(added)} />
          <KeyProblemBox reason={Option.orElse(keyReasonOf(added), () => keyReasonOf(released))} />
        </>
      }
      action={
        <Button
          large
          block
          label="Passkey anlegen"
          busy={added.waiting || released.waiting}
          onPress={() => void add()}
        />
      }
    >
      <SceneBody>
        <KeyRing />
        <Sheet>
          <Text>
            Mit einem Passkey meldest du dich mit Face ID, deinem Fingerabdruck oder deinem Handy
            an.
          </Text>
        </Sheet>
        <View style={styles.centred}>
          <SkyLink label="Später" onPress={onLater} />
        </View>
      </SceneBody>
    </Scene>
  );
}

/**
 * "Einmal abtippen": the code typed onto the card once (D97 Q7), which also signs in with it. Once it
 * checks out the device forgets the card, and the gate moves on.
 */
function ReadBack({
  accountId,
  passed,
  onShowAgain,
}: {
  readonly accountId: string;
  readonly passed: boolean;
  readonly onShowAgain: () => void;
}) {
  useTypingBack();

  const haptic = useHaptics();
  const action = KeysState.readBack(accountId);
  const [code, setCode] = useTypedCode(action);
  const [checked, check] = useAtom(action, { mode: "promiseExit" });
  const checking = useRunning(action);
  const reason = keyReasonOf(checked);
  // While the code is checked, and under its stamp, the step stays as it is.
  const held = checked.waiting || passed;

  const submit = () => {
    if (code.trim() === "" || checking() || passed) return;

    Keyboard.dismiss();
    void check(code).then((exit) => (Exit.isSuccess(exit) ? haptic("success") : undefined));
  };

  return (
    <Scene
      step="card"
      title="Einmal abtippen"
      lead="So weißt du, dass du ihn richtig aufgeschrieben hast."
      problem={
        <>
          <KeyStop accountId={accountId} reason={reason} />
          <ProblemText reason={reasonOf(checked)} />
        </>
      }
      action={
        <Button
          large
          block
          label="Prüfen"
          busy={held}
          disabled={code.trim() === ""}
          onPress={submit}
        />
      }
    >
      <SceneBody>
        <TypedCard
          value={code}
          onChangeText={setCode}
          onSubmitEditing={submit}
          readOnly={held}
          invalid={Option.isSome(reason) || checked.pipe(reasonOf, Option.isSome)}
        >
          <Stamp>{passed ? "stimmt" : undefined}</Stamp>
        </TypedCard>
        <FetchFromPasswordManager onSky onCard={setCode} disabled={held} />
        <View style={styles.centred}>
          <SkyLink label="Code noch einmal zeigen" disabled={held} onPress={onShowAgain} />
        </View>
      </SceneBody>
    </Scene>
  );
}

/**
 * The read-back's field and "Prüfen" (D97 Q7) for a new card on "Geräte und Schlüssel" (`confirmCard`). `onChecked` follows a code that checked out.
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
  body: {
    marginTop: Tokens.space.md,
    gap: Tokens.space.sm,
    paddingBottom: Tokens.space.lg + Tokens.space.xs,
  },
  confirm: { gap: Tokens.space.md },
  center: { textAlign: "center" },
  centred: { alignItems: "center" },
});
