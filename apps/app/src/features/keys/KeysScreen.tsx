import { useAtom, useAtomValue } from "@effect/atom-react";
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
import { ReadBackForm } from "./SaveCardScreen.tsx";
import { ConfirmWaysIn } from "../ways-in/ConfirmWaysIn.tsx";
import { LinkPasskey, useUsedHere } from "../ways-in/LinkPasskey.tsx";
import { useOpenedBefore } from "../ways-in/ReconnectPasskeys.tsx";
import { WaysInSections } from "../ways-in/WaysInSections.tsx";
import { WaysIn } from "../ways-in/WaysIn.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";

const securedText: Record<NotebookKeys.SecuredBy, string> = {
  "card-or-passkey": "Du kommst auch ohne dieses Gerät an dein Notizbuch.",
  devices: NotebookKeys.onlyDevicesOpen,
  "this-device":
    "Dein Notizbuch hängt an diesem Gerät. Geht es verloren, sind deine Noten und Hausaufgaben weg. Niemand kann sie zurückholen, auch Studienbuch nicht.",
};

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

  return { card, setCard, waiting, setWaiting, passkeyResult, setPasskeyResult };
}

function Keys({ accountId }: { readonly accountId: string }) {
  const screen = useKeysScreenState();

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
          text={card.text}
          onDone={() => screen.setCard(Option.none())}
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
  const takesNew = useAtomValue(WaysInState.takesNew(accountId));
  const opened = useOpenedBefore();

  const used = useUsedHere();

  // From the list this page shows, which is newer than the last key check behind the notice.
  const step = Option.match(AsyncResult.value(useAtomValue(WaysInState.shown(accountId))), {
    onNone: () => "nothing" as const,
    onSome: (listed) => WaysIn.linkStep(listed, used.credentialId),
  });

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

  // Where the student has to act, "Notfallkarte erstellen" stands with the reason at the top.
  const cardAbove =
    step === "ask" || (AsyncResult.isSuccess(summary) && summary.value.securedBy === "devices");

  const confirmAbove = cardAbove && Option.contains(screen.waiting, "code");

  const cardProblem = Option.filter(keyReasonOf(created), (reason) => reason !== "not-fresh");

  const cardButton = (
    <Button
      label="Notfallkarte erstellen"
      block
      busy={created.waiting}
      onPress={() => void newCard()}
    />
  );

  const confirmation = (
    <ConfirmSignIn
      accountId={accountId}
      why="Für eine neue Notfallkarte oder einen neuen Passkey meldest du dich einmal neu an. So kann niemand mit deinem entsperrten Gerät heimlich einen Weg in dein Notizbuch anlegen."
      onConfirmed={retry}
    />
  );

  return (
    <HeroScreen
      title="Geräte und Schlüssel"
      subtitle="Womit du in dein Notizbuch kommst"
      back="/profil"
    >
      {/* A review comes before "Abgesichert", which would say that all is well, and before a new way
          in, which the server takes only after it. */}
      <ConfirmWaysIn accountId={accountId} opened={opened}>
        {!takesNew ? (
          // During the review the page says itself what to do first.
          !unreviewed &&
          AsyncResult.isSuccess(summary) &&
          summary.value.securedBy !== "card-or-passkey" ? (
            <Card padded title="Notizbuch absichern">
              <Text variant="subhead">{NotebookKeys.sentence.elsewhere}</Text>
            </Card>
          ) : null
        ) : confirmAbove ? (
          // The confirmation shows where the student pressed.
          confirmation
        ) : (
          <LinkPasskey
            accountId={accountId}
            step={step}
            used={used}
            creating={created.waiting}
            cardProblem={cardProblem}
            onCard={() => void newCard()}
          />
        )}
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
          onSuccess: ({ value: { securedBy } }) => (
            <Card padded>
              <View style={styles.status}>
                <StatusSticker
                  status={securedBy === "card-or-passkey" ? "confirmed" : "attention"}
                  size={32}
                />
                <View style={styles.grow}>
                  <Text
                    variant="title2"
                    style={{
                      color: securedBy === "card-or-passkey" ? color.accent : color.warning,
                    }}
                  >
                    {securedBy === "card-or-passkey" ? "Abgesichert" : "Nicht abgesichert"}
                  </Text>
                  <Text variant="subhead" style={{ color: color.inkSoft }}>
                    {securedText[securedBy]}
                  </Text>
                </View>
              </View>
              {securedBy === "devices" && step !== "ask" && !confirmAbove && takesNew ? (
                <>
                  <KeyProblem reason={cardProblem} />
                  {cardButton}
                </>
              ) : null}
            </Card>
          ),
        })}
        {/* Also where the notebook is locked here, which removes devices only. */}
        <WaysInSections
          accountId={accountId}
          opened={opened}
          asksAbove={step !== "nothing" && takesNew}
          onCard={takesNew ? () => void newCard() : undefined}
        />
      </ConfirmWaysIn>
      {/* The actions need the device's key, which the summary waits for. */}
      {!AsyncResult.isSuccess(summary) || !takesNew ? null : Option.isSome(screen.waiting) ? (
        confirmAbove ? null : (
          confirmation
        )
      ) : (
        <View style={styles.actions}>
          {cardAbove ? null : cardButton}
          {!cardAbove && NotebookKeys.holdsCard(summary.value) ? (
            <Text variant="subhead" style={{ color: color.inkSoft }}>
              Deine alte Notfallkarte gilt dann nicht mehr.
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
            reason={Option.orElse(cardAbove ? Option.none() : cardProblem, () =>
              Option.filter(keyReasonOf(added), (reason) => reason !== "not-fresh"),
            )}
          />
          <ProblemText
            reason={Option.filter(reasonOf(added), (reason) => reason !== "not-fresh")}
          />
          {Option.match(screen.passkeyResult, {
            onNone: () => null,
            onSome: (result) => (
              <Text variant="subhead" style={{ color: color.inkSoft }}>
                {result === "opens"
                  ? "Passkey gespeichert. Er meldet dich an und öffnet dein Notizbuch."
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
 * "Deine Notfallkarte": the new code, until "Fertig". The device keeps it until then, so after a
 * restart the card step shows it again (`NotebookKeys.replaceCard`).
 */
function NewCard({
  accountId,
  text,
  onDone,
}: {
  readonly accountId: string;
  readonly text: Redacted.Redacted;
  readonly onDone: () => void;
}) {
  const { color } = Theme.useTheme();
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
      <View style={styles.actions}>
        <KeyProblem reason={keyReasonOf(released)} />
        <SaveToPasswordManager text={text} />
        <CardPdfButton text={text} />
        <Button
          label="Fertig"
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
