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
import type * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { ProblemText, reasonOf, reasonOfExit } from "../account/AccountForm.tsx";
import { CardPdfButton, useCardPdf } from "./CardPdfButton.tsx";
import { ConfirmSignIn } from "./ConfirmSignIn.tsx";
import { CardCode, KeyProblem, keyReasonOf, keyReasonOfExit, newCardLead } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { SaveToPasswordManager } from "./PasswordManagerButtons.tsx";
import { ReadBackForm, SaveCardScreen } from "./SaveCardScreen.tsx";
import { ConfirmWaysIn } from "../ways-in/ConfirmWaysIn.tsx";
import { useOpenedBefore } from "../ways-in/ReconnectPasskeys.tsx";
import { WaysInSections } from "../ways-in/WaysInSections.tsx";
import { WaysInState } from "../ways-in/WaysInState.ts";

/**
 * "Geräte und Schlüssel": what happens if this device is gone, every way into the notebook by
 * section (`WaysInSections`), and the methods to add.
 */
export function KeysScreen() {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => <Redirect href="/anmelden" />,
    onSome: (accountId) => <Keys accountId={accountId} />,
  });
}

const whyAdds =
  "Für eine neue Notfallkarte oder einen neuen Passkey meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät heimlich einen Weg in dein Notizbuch anlegen.";

const passkeyOpens = "Passkey gespeichert. Er meldet dich an und öffnet dein Notizbuch.";

/** What waits for a fresh sign-in. */
type Waiting = "code" | "passkey";

/**
 * The screen's own memory: a new Notfallkarte while it shows, which nothing stores, and the action
 * that waits for the student to sign in again.
 */
export function useKeysScreenState() {
  const [card, setCard] = useState(Option.none<NotebookKeys.NewCard>());
  const [waiting, setWaiting] = useState(Option.none<Waiting>());
  const [passkeyResult, setPasskeyResult] = useState(Option.none<KeysState.NewPasskey>());
  // Whether the card the student just confirmed replaces one, which a restart forgets.
  const [replaces, setReplaces] = useState(false);

  return {
    card,
    setCard,
    waiting,
    setWaiting,
    passkeyResult,
    setPasskeyResult,
    replaces,
    setReplaces,
  };
}

function Keys({ accountId }: { readonly accountId: string }) {
  const screen = useKeysScreenState();

  // The gate that shows the card step covers the tabs only, and the student confirms here too.
  const replaced = useAtomValue(KeysState.pendingCard(accountId)).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.filter((card) => card.replaced),
  );

  if (Option.isSome(replaced) && Option.isNone(screen.card)) {
    return <SaveCardScreen accountId={accountId} card={replaced.value} />;
  }

  return Option.match(screen.card, {
    onSome: (card) =>
      card.readBack ? (
        <ReadBackCard
          accountId={accountId}
          text={card.text}
          onDone={() => screen.setCard(Option.none())}
        />
      ) : (
        <NewCard
          accountId={accountId}
          card={card}
          onDone={() => {
            screen.setCard(Option.none());
            screen.setReplaces(card.replaces);
          }}
        />
      ),
    onNone: () => <Overview accountId={accountId} screen={screen} />,
  });
}

function Overview({
  accountId,
  screen,
}: {
  readonly accountId: string;
  readonly screen: ReturnType<typeof useKeysScreenState>;
}) {
  const router = useRouter();
  const { color } = Theme.useTheme();
  const summary = useAtomValue(KeysState.summary(accountId));
  const unreviewed = useAtomValue(KeysState.stands) === "unreviewed";
  const opened = useOpenedBefore();

  const [created, createCard] = useAtom(KeysState.createRecoveryCode(accountId), {
    mode: "promiseExit",
  });

  const [added, addPasskey] = useAtom(KeysState.addPasskey(accountId), { mode: "promiseExit" });

  const second = AsyncResult.isSuccess(summary) && NotebookKeys.opensWithPasskey(summary.value);

  const newCard = async () => {
    const exit = await createCard();

    if (Exit.isSuccess(exit)) return screen.setCard(Option.some(exit.value));

    if (Option.contains(keyReasonOfExit(exit), "not-fresh")) screen.setWaiting(Option.some("code"));
  };

  const newPasskey = async () => {
    const exit = await addPasskey();

    if (Exit.isSuccess(exit)) return screen.setPasskeyResult(Option.some(exit.value));

    const stale =
      Option.contains(reasonOfExit(exit), "not-fresh") ||
      Option.contains(keyReasonOfExit(exit), "not-fresh");

    if (stale) screen.setWaiting(Option.some("passkey"));
  };

  const retry = () => {
    const waited = screen.waiting;

    screen.setWaiting(Option.none());

    if (Option.contains(waited, "code")) void newCard();

    if (Option.contains(waited, "passkey")) void newPasskey();
  };

  // The list needs the server, so this says what only the device knows.
  const unheard = useAtomValue(KeysState.pendingCard(accountId)).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.exists(NotebookKeys.isUnheard),
  );

  return (
    <HeroScreen
      title="Geräte und Schlüssel"
      subtitle="Womit du in dein Notizbuch kommst"
      back="/profil"
    >
      {unheard ? <UnheardCard accountId={accountId} replaces={screen.replaces} /> : null}
      {/* A review comes before "Abgesichert", which would say that all is well. */}
      <ConfirmWaysIn accountId={accountId} opened={opened}>
        {AsyncResult.match(summary, {
          onInitial: () => null,
          onFailure: () => (
            <Card padded>
              {summary.pipe(keyReasonOf, Option.isNone) ? (
                <Text variant="subhead" style={{ color: color.danger }}>
                  Das hat nicht geklappt. Versuch es noch einmal.
                </Text>
              ) : null}
              <KeyProblem reason={keyReasonOf(summary)} />
              {Option.contains(keyReasonOf(summary), "locked") ? (
                <Link
                  label="Notizbuch entsperren"
                  onPress={() => router.push("/notizbuch-entsperren")}
                />
              ) : null}
            </Card>
          ),
          onSuccess: ({ value }) => (
            <>
              <Card padded>
                <View style={styles.status}>
                  <StatusSticker status={value.secured ? "confirmed" : "attention"} size={32} />
                  <View style={styles.grow}>
                    <Text
                      variant="title2"
                      style={{ color: value.secured ? color.accent : color.warning }}
                    >
                      {value.secured ? "Abgesichert" : "Nicht abgesichert"}
                    </Text>
                    <Text variant="subhead" style={{ color: color.inkSoft }}>
                      {value.secured
                        ? "Du kommst auch ohne dieses Gerät an dein Notizbuch."
                        : "Dein Notizbuch hängt an diesem Gerät. Geht es verloren, sind deine Noten und Hausaufgaben weg. Niemand kann sie zurückholen, auch Studienbuch nicht."}
                    </Text>
                  </View>
                </View>
              </Card>
            </>
          ),
        })}
        {/* Also where the notebook is locked here, which removes devices only. */}
        <WaysInSections accountId={accountId} opened={opened} />
      </ConfirmWaysIn>
      {/* The actions need the device's key, which the summary waits for, and the server takes no new
          way in before the student's review (`ConfirmWaysIn`). */}
      {!AsyncResult.isSuccess(summary) || unreviewed ? null : Option.isSome(screen.waiting) ? (
        <ConfirmSignIn accountId={accountId} purpose="adds" why={whyAdds} onConfirmed={retry} />
      ) : (
        <View style={styles.actions}>
          <Button
            label="Notfallkarte erstellen"
            block
            busy={created.waiting}
            onPress={() => void newCard()}
          />
          {AsyncResult.isSuccess(summary) && NotebookKeys.holdsCard(summary.value) ? (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              Deine alte Notfallkarte gilt, bis du die neue bestätigt hast.
            </Text>
          ) : null}
          <Button
            label={second ? "Weiteren Passkey hinzufügen" : "Passkey hinzufügen"}
            kind="quiet"
            block
            busy={added.waiting}
            onPress={() => void newPasskey()}
          />
          {/* A second passkey in the same keychain would fall with the first (D59). */}
          {second ? (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              Ein zweiter Passkey ist ein eigener Weg zurück, wenn er auf einem Sicherheitsschlüssel
              liegt oder in einem anderen Apple- oder Google-Konto als der erste.
            </Text>
          ) : null}
          <KeyProblem
            reason={keyReasonOf(created).pipe(
              Option.orElse(() => keyReasonOf(added)),
              Option.filter((reason) => reason !== "not-fresh"),
            )}
          />
          {Option.contains(reasonOf(added), "passkey-registered") ? (
            <RegisteredPasskey accountId={accountId} />
          ) : (
            <ProblemText
              reason={Option.filter(reasonOf(added), (reason) => reason !== "not-fresh")}
            />
          )}
          {Option.match(screen.passkeyResult, {
            onNone: () => null,
            onSome: (result) => (
              <Text variant="subhead" style={{ color: color.inkSoft }}>
                {result === "opens"
                  ? passkeyOpens
                  : "Passkey gespeichert. Damit meldest du dich an. Dein Notizbuch kann er nicht öffnen, deshalb ist eine Notfallkarte wichtig."}
              </Text>
            ),
          })}
        </View>
      )}
    </HeroScreen>
  );
}

/**
 * The student has the new card, and the server hasn't heard so. It hears once it answers, unless the
 * sign-in got too old for that meanwhile. `replaces` says that an older card still counts.
 */
function UnheardCard({
  accountId,
  replaces,
}: {
  readonly accountId: string;
  readonly replaces: boolean;
}) {
  const reason = useAtomValue(KeysState.cardProblem);
  const again = useAtomRefresh(KeysState.status(accountId));
  const waits = "Deine neue Notfallkarte ist noch nicht bestätigt.";

  if (Option.contains(reason, "not-fresh")) {
    return (
      <>
        <Card padded>
          <Text variant="subhead">{waits}</Text>
        </Card>
        <ConfirmSignIn accountId={accountId} purpose="adds" why={whyAdds} onConfirmed={again} />
      </>
    );
  }

  const until = Option.filter(reason, (each) => each === "busy" || each === "server-error").pipe(
    Option.match({
      onNone: () => "Das passiert von selbst, sobald dieses Gerät wieder Internet hat.",
      onSome: (each) => NotebookKeys.sentence[each],
    }),
  );

  return (
    <Card padded>
      <Text variant="subhead">
        {[waits, until, ...(replaces ? ["Bis dahin gilt auch deine alte noch."] : [])].join(" ")}
      </Text>
    </Card>
  );
}

/**
 * "Passkey hinzufügen" met one the account has. After a cancelled second prompt such a passkey only
 * signs in, and using it once here links it to the notebook, unless it can't open one.
 */
function RegisteredPasskey({ accountId }: { readonly accountId: string }) {
  const [linking, link] = useAtom(KeysState.withPasskey(accountId), { mode: "promiseExit" });

  const unlinked = Option.exists(
    AsyncResult.value(useAtomValue(WaysInState.shown(accountId))),
    ({ rows }) => rows.passkeys.some((row) => row.wrappers.length === 0),
  );

  if (Option.exists(AsyncResult.value(linking), (used) => used.can === "opens")) {
    return <Text variant="subhead">{passkeyOpens}</Text>;
  }

  if (Option.exists(AsyncResult.value(linking), (used) => used.can === "signs-in-only")) {
    return (
      <Text variant="subhead">
        Dieser Passkey meldet dich an. Dein Notizbuch kann er nicht öffnen, deshalb ist eine
        Notfallkarte wichtig.
      </Text>
    );
  }

  if (!unlinked) return <ProblemText reason={Option.some("passkey-registered")} />;

  return (
    <>
      <Text variant="subhead">
        Dieser Passkey gehört schon zu deinem Konto. Er meldet dich an, öffnet dein Notizbuch aber
        noch nicht. Benutz ihn hier einmal, dann siehst du, ob er es öffnen kann.
      </Text>
      <Button
        label="Passkey jetzt verbinden"
        kind="outline"
        block
        busy={linking.waiting}
        onPress={() => void link()}
      />
      <KeyProblem reason={keyReasonOf(linking)} />
      <ProblemText reason={reasonOf(linking)} />
    </>
  );
}

/**
 * "Deine Notfallkarte": the new code, until the student has it. The device keeps it until then, so
 * after a restart the card step shows it again (`NotebookKeys.replaceCard`), and says so there when
 * another device's card was confirmed first.
 */
function NewCard({
  accountId,
  card: { text, replaces },
  onDone,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.NewCard;
  readonly onDone: () => void;
}) {
  const { color } = Theme.useTheme();
  const pdf = useCardPdf();
  const [released, release] = useAtom(KeysState.cardSaved(accountId), { mode: "promiseExit" });

  return (
    <HeroScreen title="Deine Notfallkarte" subtitle={newCardLead}>
      <Card padded>
        <CardCode text={text} />
      </Card>
      <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
        Du siehst den Code nur jetzt. Schreib ihn ab und heb ihn bei deinen Zeugnissen auf. Kein
        Screenshot: Fotos sieht jeder, der dein entsperrtes Gerät hat.
      </Text>
      {replaces ? (
        <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
          Bis du unten bestätigst, gilt auch deine alte Notfallkarte noch. Hast du sie verloren,
          dann bestätige am besten gleich.
        </Text>
      ) : null}
      <View style={styles.actions}>
        <KeyProblem reason={keyReasonOf(released)} />
        <SaveToPasswordManager text={text} />
        <CardPdfButton text={text} />
        {/* The student says so either way: a download the browser asked about may not have happened. */}
        <Button
          label={pdf ? "Ich habe ihn gesichert" : "Ich habe ihn aufgeschrieben"}
          block
          busy={released.waiting}
          onPress={() =>
            void release().then((exit) => (Exit.isSuccess(exit) ? onDone() : undefined))
          }
        />
      </View>
    </HeroScreen>
  );
}

/** Where a new card that waits for its read-back is: its code, or typing it back. */
export function useReadBackStep() {
  return useState<"card" | "read-back">("card");
}

/**
 * A new card of an account without an address: the code, then typed back once (D97 Q7). Only the
 * read-back makes it count, retires the old card and signs out the other devices
 * (`NotebookKeys.confirmCard`). Leaving before that changes nothing, and the old card works on.
 */
function ReadBackCard({
  accountId,
  text,
  onDone,
}: {
  readonly accountId: string;
  readonly text: Redacted.Redacted;
  readonly onDone: () => void;
}) {
  const { color } = Theme.useTheme();
  const [step, setStep] = useReadBackStep();
  const pdf = useCardPdf();

  if (step === "read-back") {
    return (
      <HeroScreen
        title="Einmal abtippen"
        subtitle="Tipp den Code von deiner neuen Karte ab."
        back="/profil"
      >
        <Card padded>
          <Text variant="subhead" style={{ color: color.inkSoft }}>
            So weißt du, dass du ihn richtig aufgeschrieben hast. Erst dann gilt die neue Karte.
            Deine alte gilt dann nicht mehr, und deine anderen Geräte werden abgemeldet.
          </Text>
          <ReadBackForm action={KeysState.confirmCard(accountId)} onChecked={onDone} />
        </Card>
        <View style={styles.again}>
          <Link label="Code noch einmal zeigen" variant="subhead" onPress={() => setStep("card")} />
        </View>
      </HeroScreen>
    );
  }

  return (
    <HeroScreen title="Deine Notfallkarte" subtitle={newCardLead} back="/profil">
      <Card padded>
        <CardCode text={text} />
      </Card>
      <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
        Schreib ihn ab und heb ihn bei deinen Zeugnissen auf. Kein Screenshot: Fotos sieht jeder,
        der dein entsperrtes Gerät hat. Bis du ihn gleich einmal abgetippt hast, gilt deine alte
        Notfallkarte weiter.
      </Text>
      <View style={styles.actions}>
        <SaveToPasswordManager text={text} />
        <CardPdfButton text={text} />
        {/* The student says so either way: a download the browser asked about may not have happened. */}
        <Button
          label={pdf ? "Ich habe ihn gesichert" : "Ich habe ihn aufgeschrieben"}
          block
          onPress={() => setStep("read-back")}
        />
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  again: { alignItems: "center" },
  status: { flexDirection: "row", gap: Tokens.space.md, alignItems: "flex-start" },
  grow: { flex: 1, gap: Tokens.space.xs },
  actions: { gap: Tokens.space.md },
  note: { paddingHorizontal: Tokens.space.lg },
});
