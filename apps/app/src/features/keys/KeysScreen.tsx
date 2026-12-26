import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { StyleSheet, View } from "react-native";

import type { StoragePersistence } from "../../infra/offline/StoragePersistence.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { useEndsWithPage } from "../../ui/useEndsWithPage.ts";
import { useWhileShown } from "../../ui/useWhileShown.ts";
import { ProblemText, reasonOf, reasonOfExit } from "../account/AccountForm.tsx";
import { AccountState } from "../account/AccountState.ts";
import { CardPdfButton, useCardPdf } from "./CardPdfButton.tsx";
import { ConfirmSignIn } from "./ConfirmSignIn.tsx";
import {
  anotherCode,
  CardCode,
  KeyProblem,
  keyReasonOf,
  keyReasonOfExit,
  newCardLead,
} from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";
import { SaveToPasswordManager } from "./PasswordManagerButtons.tsx";
import { ReadBackCard } from "./ReadBackCard.tsx";
import { SaveCardScreen } from "./SaveCardScreen.tsx";
import { ConfirmWaysIn } from "../ways-in/ConfirmWaysIn.tsx";
import { LinkPasskey, useUsedHere } from "../ways-in/LinkPasskey.tsx";
import { WaysInSections } from "../ways-in/WaysInSections.tsx";
import { WaysIn } from "../ways-in/WaysIn.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";

const securedText = (risk: StoragePersistence.Risk): Record<NotebookKeys.SecuredBy, string> => ({
  "card-or-passkey": "Du kommst auch ohne dieses Gerät an dein Notizbuch.",
  devices: NotebookKeys.onlyDevicesOpen,
  "this-device": `Dein Notizbuch hängt an diesem Gerät. ${NotebookKeys.lossHere(risk)} Niemand kann sie zurückholen, auch Studienbuch nicht.`,
});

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

  // The device may be the only one to show it, and a press on Profil's list would take it away.
  OnSecondPage.useWhole(Option.isSome(replaced) || Option.isSome(screen.card));

  const showsAnother = Option.exists(
    Option.all([replaced, screen.card]),
    ([old, card]) => Redacted.value(old.text) !== Redacted.value(card.text),
  );

  if (Option.isSome(replaced) && !showsAnother) {
    return (
      <SaveCardScreen
        accountId={accountId}
        card={replaced.value}
        passed={false}
        onLeft={() => screen.setCard(Option.none())}
      />
    );
  }

  return Option.match(screen.card, {
    onSome: (card) =>
      card.readBack ? (
        <ReadBackCard
          accountId={accountId}
          text={card.text}
          again={card.again}
          then="Deine alte gilt dann nicht mehr, und deine anderen Geräte werden abgemeldet."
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
  const risk = KeysState.useRisk();
  const takesNew = useAtomValue(WaysInState.takesNew(accountId));
  const whyNotNew = useAtomValue(WaysInState.whyNotNew(accountId));
  const used = useUsedHere();

  // From the list this page shows, which is newer than the last key check behind the notice.
  const step = Option.match(AsyncResult.value(useAtomValue(WaysInState.shown(accountId))), {
    onNone: () => "nothing" as const,
    onSome: (listed) => WaysIn.linkStep(listed, used.credentialId),
  });

  const [created, createCard] = useAtom(KeysState.createRecoveryCode(accountId), {
    mode: "promiseExit",
  });

  useEndsWithPage(KeysState.createRecoveryCode(accountId));
  const whileShown = useWhileShown();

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
  const pending = useAtomValue(KeysState.pendingCard(accountId)).pipe(
    AsyncResult.value,
    Option.flatten,
    Option.filter(NotebookKeys.isUnheard),
  );

  // Entries that wait for "Kurz bestätigen" ask for it first.
  const others = WaysInState.confirmsFirst.has(useAtomValue(KeysState.stands));
  const unheard = others ? Option.none() : pending;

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
      purpose="adds"
      why={whyAdds}
      onConfirmed={whileShown(retry)}
    />
  );

  return (
    <HeroScreen
      title="Geräte und Schlüssel"
      subtitle="Womit du in dein Notizbuch kommst"
      back="/profil"
      field
    >
      {Option.match(unheard, {
        onNone: () => null,
        onSome: ({ late }) =>
          late ? (
            <LateCard
              accountId={accountId}
              onShown={(card) => whileShown(() => screen.setCard(Option.some(card)))()}
            />
          ) : (
            <UnheardCard accountId={accountId} replaces={screen.replaces} />
          ),
      })}
      {/* A review comes before "Abgesichert", which would say that all is well, and before a new way
          in, which the server takes only after it. */}
      <ConfirmWaysIn accountId={accountId}>
        {Option.isSome(whyNotNew) &&
        AsyncResult.isSuccess(summary) &&
        summary.value.securedBy !== "card-or-passkey" ? (
          <Card padded title="Notizbuch absichern">
            <Text variant="subhead">{NotebookKeys.sentence[whyNotNew.value]}</Text>
          </Card>
        ) : null}
        {!takesNew ? null : confirmAbove ? (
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
                  <Heading
                    variant="title2"
                    style={{
                      color: securedBy === "card-or-passkey" ? color.accent : color.warning,
                    }}
                  >
                    {securedBy === "card-or-passkey" ? "Abgesichert" : "Nicht abgesichert"}
                  </Heading>
                  <Text variant="subhead" style={{ color: color.inkSoft }}>
                    {securedText(risk)[securedBy]}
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
            reason={Option.orElse(cardAbove ? Option.none() : cardProblem, () =>
              Option.filter(keyReasonOf(added), (reason) => reason !== "not-fresh"),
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

/** A card whose word came too late: "Kurz bestätigen" shows its code again (`LateCard.again`). */
function LateCard({
  accountId,
  onShown,
}: {
  readonly accountId: string;
  readonly onShown: (card: NotebookKeys.NewCard) => void;
}) {
  const [shown, show] = useAtom(WaysInState.lateCard(accountId), { mode: "promiseExit" });

  return (
    <>
      <Card padded>
        <Text variant="subhead">{NotebookKeys.unconfirmedCard}</Text>
        <KeyProblem reason={keyReasonOf(shown)} />
      </Card>
      <ConfirmSignIn
        accountId={accountId}
        purpose="adds"
        why={whyAdds}
        onConfirmed={() =>
          void show().then((exit) => (Exit.isSuccess(exit) ? onShown(exit.value) : undefined))
        }
      />
    </>
  );
}

/**
 * The student has the new card, and the server hasn't heard so. It hears once it answers, unless the
 * sign-in got too old for that meanwhile. `replaces` says that an older card still counts.
 */
export function UnheardCard({
  accountId,
  replaces,
}: {
  readonly accountId: string;
  readonly replaces: boolean;
}) {
  const reason = useAtomValue(KeysState.cardProblem);
  const again = useAtomRefresh(KeysState.status(accountId));

  if (Option.contains(reason, "not-fresh")) {
    return (
      <>
        <Card padded>
          <Text variant="subhead">{NotebookKeys.unconfirmedCard}</Text>
        </Card>
        <ConfirmSignIn accountId={accountId} purpose="adds" why={whyAdds} onConfirmed={again} />
      </>
    );
  }

  // On a locked device the card opens nothing yet, and goes out once the notebook is open.
  const why = Option.map(reason, (each) => (each === "no-match" ? "locked" : each));

  const until = Option.filter(
    why,
    (each) => each === "busy" || each === "server-error" || each === "locked",
  ).pipe(
    Option.match({
      onNone: () => "Das passiert von selbst, sobald dieses Gerät den Server erreicht.",
      onSome: (each) => NotebookKeys.sentence[each],
    }),
  );

  return (
    <Card padded>
      <Text variant="subhead">
        {[
          NotebookKeys.unconfirmedCard,
          until,
          ...(replaces ? ["Bis dahin gilt auch deine alte noch."] : []),
        ].join(" ")}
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
  card: { text, replaces, again },
  onDone,
}: {
  readonly accountId: string;
  readonly card: NotebookKeys.NewCard;
  readonly onDone: () => void;
}) {
  const { color } = Theme.useTheme();
  const pdf = useCardPdf();
  const [released, release] = useAtom(KeysState.cardSaved(accountId), { mode: "promiseExit" });
  // Another page made a newer card, and "Notfallkarte erstellen" is on the page before this one.
  const gone = Option.contains(keyReasonOf(released), "not-staged");
  const keepsNothing = AsyncResult.getOrElse(useAtomValue(AccountState.keepsNothing), () => false);
  const risk = KeysState.useRisk();
  // Any other device shows it again on the card step, until the student has it.
  const onlyNow = keepsNothing || risk === "window";

  return (
    <HeroScreen title="Deine Notfallkarte" subtitle={newCardLead}>
      <Card padded>
        <CardCode text={text} />
      </Card>
      <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
        {onlyNow ? "Du siehst den Code nur jetzt. " : null}
        Schreib ihn ab und heb ihn bei deinen Zeugnissen auf. Kein Screenshot: Fotos sieht jeder,
        der dein entsperrtes Gerät hat.
      </Text>
      {again ? (
        <Text variant="subhead" style={[styles.note, { color: color.inkSoft }]}>
          {anotherCode}
        </Text>
      ) : null}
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
        {gone ? (
          <Button label="Weiter" block onPress={onDone} />
        ) : (
          <Button
            label={pdf ? "Ich habe ihn gesichert" : "Ich habe ihn aufgeschrieben"}
            block
            busy={released.waiting}
            onPress={() =>
              void release(text).then((exit) => (Exit.isSuccess(exit) ? onDone() : undefined))
            }
          />
        )}
      </View>
    </HeroScreen>
  );
}

const styles = StyleSheet.create({
  status: { flexDirection: "row", gap: Tokens.space.md, alignItems: "flex-start" },
  grow: { flex: 1, gap: Tokens.space.xs },
  actions: { gap: Tokens.space.md },
  note: { paddingHorizontal: Tokens.space.lg },
});
