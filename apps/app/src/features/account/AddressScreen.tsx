import { useAtom, useAtomRefresh, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Accounts } from "@stu/api/Accounts";
import { Keys } from "@stu/api/Keys";
import { StatusSticker } from "@stu/domain-ui/status/StatusSticker";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { EmailAddress } from "@stu/ui/EmailAddress";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Redirect } from "expo-router";
import { useState, type ReactNode } from "react";
import { Keyboard, StyleSheet, TextInput, View } from "react-native";

import { Dates } from "../../ui/Dates.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { StackOptions } from "../../ui/navigation/StackOptions.ts";
import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { OwnRoute } from "../../ui/OwnRoute.tsx";
import { SettingsGroup, SettingsRow } from "../../ui/SettingsRow.tsx";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { useEndsWithPage } from "../../ui/useEndsWithPage.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { useWhileShown } from "../../ui/useWhileShown.ts";
import { WayArt } from "../../ui/WayArt.ts";
import { ConfirmSignInAbove } from "../keys/ConfirmSignIn.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { KeyStop } from "../keys/KeyStop.tsx";
import { keyReasonOfExit } from "../keys/KeysUi.tsx";
import type { NotebookKeys } from "../keys/NotebookKeys.ts";
import { ReadBackCard } from "../keys/ReadBackCard.tsx";
import { WithoutCard } from "../keys/WithoutCard.ts";
import type { WaysIn } from "../ways-in/WaysIn.ts";
import { WaysInServer } from "../ways-in/WaysInServer.ts";
import { WaysInState } from "../ways-in/WaysInState.ts";
import { ProblemBox, useCredentials } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { Address } from "./Address.ts";
import { ReadAddress } from "./AddressRow.tsx";
import { AddressState } from "./AddressState.ts";
import { CodeField, ResendCode, useCode, useForgetAnswer, useUnanswered } from "./CodeField.tsx";

/**
 * "E-Mail-Adresse", behind Profil: adding an address to an account that signed up without one,
 * changing it and taking it off (ADR 0050). The mailed code and, for an account without one, the
 * password confirm it in one step. Every step needs the server. Only a removal that has to replace
 * the Notfallkarte touches the notebook's key.
 */
export function AddressScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <Redirect href="/" />,
    onSome: (accountId) => (
      <>
        <ReadAddress />
        <Steps accountId={accountId} />
      </>
    ),
  });
}

/** The way in that stays after a removal, as the screen says it. */
type StaysBy = "mit deiner Notfallkarte" | "mit deinem Passkey";

/**
 * The address typed for the next code, whether it replaces the one the account has, and what stays
 * after a removal here, in this screen's memory only. "Andere Adresse" brings the waiting one back
 * to correct.
 */
export function useTypedAddress() {
  const [email, setEmail] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [removed, setRemoved] = useState(Option.none<StaysBy>());

  return {
    email,
    setEmail,
    replacing,
    replace: () => {
      setReplacing(true);
      setRemoved(Option.none());
    },
    done: () => {
      setReplacing(false);
      setEmail("");
      setRemoved(Option.none());
    },
    removed,
    remove: (staysBy: StaysBy) => setRemoved(Option.some(staysBy)),
  };
}

/** What a step runs again once "Kurz bestätigen" made the sign-in fresh, in its memory only. */
export function useAfterSignIn<Step extends string>() {
  return useState(Option.none<Step>());
}

/** The steps of the wait this component shows (`AddressState.waitSteps`), as long as it shows. */
export function useWaitSteps() {
  const [steps] = useState(AddressState.waitSteps);

  return steps;
}

type Typed = ReturnType<typeof useTypedAddress>;

function Steps({ accountId }: { readonly accountId: string }) {
  const { known, waiting } = AddressState.useStanding(accountId);
  const typed = useTypedAddress();

  if (Option.isSome(waiting)) {
    return (
      <WaitingForCode
        key={waiting.value.email}
        accountId={accountId}
        waiting={waiting.value}
        asksPassword={Address.asksPassword(known, waiting.value)}
        typed={typed}
      />
    );
  }

  return Address.Known.$match(known, {
    Unread: () => <Step title="E-Mail-Adresse" />,
    Unanswered: () => <Unanswered accountId={accountId} />,
    Missing: () => (
      <NewAddress
        accountId={accountId}
        title="E-Mail-Adresse hinzufügen"
        why={why.add}
        typed={typed}
      />
    ),
    Confirmed: ({ email }) =>
      typed.replacing ? (
        <NewAddress
          accountId={accountId}
          title="Neue E-Mail-Adresse"
          why={why.change}
          typed={typed}
          onCancel={typed.done}
        />
      ) : (
        <Confirmed
          accountId={accountId}
          email={email}
          onChange={typed.replace}
          onRemoved={typed.remove}
        />
      ),
  });
}

const why = {
  add: "Bevor du eine E-Mail-Adresse hinzufügst, bestätige kurz, dass du es bist.",
  change: "Bevor du deine E-Mail-Adresse änderst, bestätige kurz, dass du es bist.",
  remove: "Bevor du deine E-Mail-Adresse entfernst, bestätige kurz, dass du es bist.",
};

/** A step on the canvas, as every page behind Profil. */
function Step({ title, children }: { readonly title: string; readonly children?: ReactNode }) {
  return (
    <HeroScreen title={title} back="/profil" bar={{}} field>
      {/* The new card's pages bring iOS's header (`Confirmed`), and this one has its own way back. */}
      <OwnRoute options={{ headerShown: false }} />
      {children}
    </HeroScreen>
  );
}

/** A step's first words, which take the focus from the button that led here. */
function Lead({ children }: { readonly children: ReactNode }) {
  const focus = useFocusOnMount();

  return (
    <View ref={focus} accessible tabIndex={-1} style={styles.lead}>
      {children}
    </View>
  );
}

/** Why the last run of a step failed, under its button. A sign-in it needs shows by itself. */
function Problem({ reason }: { readonly reason: Option.Option<Address.Reason> }) {
  return Option.match(
    Option.filter(reason, (found) => !Address.needsSignIn(found)),
    {
      onNone: () => null,
      onSome: (found) => <ProblemBox>{Address.sentence[found]}</ProblemBox>,
    },
  );
}

const isProblem = Schema.is(Address.Problem);
const isUnreachable = Schema.is(WaysInServer.Unreachable);
const isSignedOut = Schema.is(Keys.SignedOut);

const reasonIn = <E,>(cause: Cause.Cause<E>): Option.Option<Address.Reason> =>
  Option.flatMap(Cause.findErrorOption(cause), (error) =>
    isProblem(error)
      ? Option.some(error.reason)
      : isUnreachable(error)
        ? Option.some(error.why)
        : isSignedOut(error)
          ? Option.some("signed-out")
          : Option.none(),
  );

const reasonOf = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isFailure(result) ? reasonIn(result.cause) : Option.none();

const reasonOfExit = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? reasonIn(exit.cause) : Option.none();

/** Whether a step needs "Kurz bestätigen" first, the new card's included. */
const signInFirst = (exit: Exit.Exit<unknown, unknown>) =>
  Option.exists(reasonOfExit(exit), Address.needsSignIn) ||
  Option.exists(
    keyReasonOfExit(exit),
    (reason) => reason === "not-fresh" || reason === "signed-out",
  );

/** The server didn't say what the address is. An ended session signs in again first. */
function Unanswered({ accountId }: { readonly accountId: string }) {
  const readAgain = useAtomRefresh(AddressState.reading);
  const ended = AccountState.useAccess() === "ended";

  return (
    <Step title="E-Mail-Adresse">
      {ended ? (
        <ConfirmSignInAbove
          accountId={accountId}
          purpose="signs-in"
          why={why.add}
          onConfirmed={readAgain}
        />
      ) : (
        <>
          <Lead>
            <Text>{Address.sentence.offline}</Text>
          </Lead>
          <Link label="Noch einmal" onPress={readAgain} />
        </>
      )}
    </Step>
  );
}

/** That a removal here worked, read out as it shows, above the form for a new address. */
function Removed({ staysBy }: { readonly staysBy: StaysBy }) {
  const { color } = Theme.useTheme();
  const text = `Deine E-Mail-Adresse ist entfernt. Du meldest dich jetzt ${staysBy} an. Vor einer Löschung wegen langer Nichtnutzung warnt dich jetzt nur noch die App.`;

  return (
    <Alert announcement={text} style={styles.removed}>
      <StatusSticker status="confirmed" size={32} />
      <View style={styles.grow}>
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {text}
        </Text>
      </View>
    </Alert>
  );
}

function NewAddress({
  accountId,
  title,
  why: reasonToConfirm,
  typed,
  onCancel,
}: {
  readonly accountId: string;
  readonly title: string;
  readonly why: string;
  readonly typed: Typed;
  /** Back to the address the account keeps, where it has one. */
  readonly onCancel?: () => void;
}) {
  const [sent, request] = useAtom(AddressState.request, { mode: "promiseExit" });
  const sending = useRunning(AddressState.request);
  const forget = useForgetAnswer(AddressState.request);
  const [after, setAfter] = useAfterSignIn<"request">();
  const whileShown = useWhileShown();
  const { email } = typed;

  const submit = async () => {
    if (email.trim() === "" || sending()) return;

    Keyboard.dismiss();

    const exit = await request(email);

    if (Exit.isSuccess(exit)) typed.done();
    else if (signInFirst(exit)) setAfter(Option.some("request"));
  };

  return (
    <Step title={title}>
      {Option.match(typed.removed, {
        onNone: () => null,
        onSome: (staysBy) => <Removed staysBy={staysBy} />,
      })}
      <Lead>
        <Text>
          Freiwillig. Mit einer E-Mail-Adresse meldest du dich auch mit Passwort an, setzt ein
          vergessenes Passwort zurück, und wir schreiben dir, bevor wir ein Konto löschen, das 13
          Monate niemand benutzt hat. Dein Notizbuch öffnet sie nicht. Dafür brauchst du weiter
          deine Notfallkarte, einen Passkey oder ein Gerät.
        </Text>
      </Lead>
      {Option.isSome(after) ? null : (
        <>
          <Field
            label="E-Mail-Adresse"
            value={email}
            onChangeText={(text) => {
              forget();
              typed.setEmail(text);
            }}
            invalid={Option.contains(reasonOf(sent), "invalid-email")}
            autoComplete="email"
            textContentType="emailAddress"
            keyboardType="email-address"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
          <Button
            label="Code schicken"
            block
            disabled={email.trim() === ""}
            busy={sent.waiting}
            onPress={() => void submit()}
          />
          <Problem reason={reasonOf(sent)} />
          {onCancel === undefined ? null : (
            <View style={styles.links}>
              <Link label="Abbrechen" variant="subhead" onPress={onCancel} />
            </View>
          )}
        </>
      )}
      {Option.isSome(after) ? (
        <ConfirmSignInAbove
          accountId={accountId}
          purpose="address"
          why={reasonToConfirm}
          onConfirmed={whileShown(() => {
            setAfter(Option.none());
            void submit();
          })}
        />
      ) : null}
    </Step>
  );
}

function WaitingForCode({
  accountId,
  waiting,
  asksPassword,
  typed,
}: {
  readonly accountId: string;
  readonly waiting: Address.Waiting;
  readonly asksPassword: boolean;
  readonly typed: Typed;
}) {
  const leave = OnSecondPage.useLeave("/profil");
  const { email } = waiting;
  const steps = useWaitSteps();
  const [result, confirm] = useAtom(steps.confirm, { mode: "promiseExit" });
  const confirming = useRunning(steps.confirm);
  const forget = useForgetAnswer(steps.confirm);
  const [resent, resend] = useAtom(steps.resend, { mode: "promiseExit" });
  const cancel = useAtomSet(AddressState.cancel);
  const code = useCode(forget);
  const { password, setPassword } = useCredentials();
  const [after, setAfter] = useAfterSignIn<"confirm" | "resend">();
  const whileShown = useWhileShown();

  // A confirmation without an answer may have set its password, so the next try sends that one.
  const unanswered = useUnanswered<string>();

  const short = asksPassword && password.length < Accounts.minPasswordLength;
  const complete = code.complete && !short;

  const submit = async () => {
    if (!complete || confirming()) return;

    Keyboard.dismiss();

    // What this run sends, not what the field holds once the answer comes.
    const sent = Option.getOrElse(unanswered.sent, () => password);

    const exit = await confirm({
      code: code.value,
      password: asksPassword ? Option.some(sent) : Option.none(),
    });

    const reason = reasonOfExit(exit);

    if (Option.contains(reason, "offline") || Option.contains(reason, "server-error")) {
      unanswered.keep(sent);
    } else unanswered.settle();

    if (signInFirst(exit)) setAfter(Option.some("confirm"));
  };

  const sendAgain = async () => {
    const exit = await resend(email);

    if (signInFirst(exit)) setAfter(Option.some("resend"));

    return Exit.isSuccess(exit);
  };

  const newCode = () => {
    code.clear();
    forget();
  };

  if (Option.isSome(after)) {
    return (
      <Step title="Schau in dein Postfach">
        <ConfirmSignInAbove
          accountId={accountId}
          // The code itself needs no fresh sign-in, only a session.
          purpose={after.value === "confirm" ? "signs-in" : "address"}
          why={asksPassword ? why.add : why.change}
          onConfirmed={whileShown(() => {
            setAfter(Option.none());

            if (after.value === "confirm") void submit();
            else void sendAgain().then((went) => (went ? newCode() : undefined));
          })}
        />
      </Step>
    );
  }

  return (
    <Step title="Schau in dein Postfach">
      <Lead>
        <Text>
          Wir haben einen Code an <EmailAddress address={email} variant="body" weight="bold" />{" "}
          geschickt. Er gilt {Accounts.codeMinutes} Minuten.
        </Text>
        <Text variant="subhead">{`Dein Code gilt bis ${Dates.time(Address.validUntil(waiting))}.`}</Text>
      </Lead>
      <CodeField value={code.value} onChangeText={code.set} ground="canvas" />
      {asksPassword ? (
        <>
          <SavedUnder email={email} />
          <Field
            label="Passwort"
            hint={`Mindestens ${Accounts.minPasswordLength} Zeichen. Damit meldest du dich mit deiner E-Mail-Adresse an.`}
            counter={
              short && password.length > 0
                ? { count: password.length, limit: Accounts.minPasswordLength }
                : undefined
            }
            value={password}
            onChangeText={(text) => {
              forget();
              setPassword(text);
            }}
            readOnly={result.waiting || Option.isSome(unanswered.sent)}
            autoComplete="new-password"
            textContentType="newPassword"
            passwordRules={`minlength: ${Accounts.minPasswordLength};`}
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
          />
        </>
      ) : null}
      <Button
        label="Bestätigen"
        block
        disabled={!complete}
        busy={result.waiting}
        onPress={() => void submit()}
      />
      <Problem reason={reasonOf(result)} />
      <ResendCode result={resent} send={sendAgain} onSent={newCode} />
      <Problem reason={reasonOf(resent)} />
      <View style={styles.links}>
        <Link
          label="Andere Adresse"
          variant="subhead"
          onPress={() => {
            typed.setEmail(email);
            typed.replace();
            cancel();
          }}
        />
        <Link
          label="Abbrechen"
          variant="subhead"
          onPress={() => {
            cancel();
            leave();
          }}
        />
      </View>
    </Step>
  );
}

/**
 * The user name a password manager saves the new password under. Nobody sees or reaches it: the
 * step names the address above.
 */
function SavedUnder({ email }: { readonly email: string }) {
  return (
    <TextInput
      value={email}
      readOnly
      autoComplete="username"
      textContentType="username"
      tabIndex={-1}
      aria-hidden
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={styles.savedUnder}
    />
  );
}

/** What the question before a removal can say would be left. */
type Left = Exclude<WaysIn.WithoutAddress, "later" | "none">;

/** What the student said yes to: this address goes, by what the question said would be left. */
interface Agreed {
  readonly email: string;
  readonly left: Left;
}

/** The new card that goes before the address, while it shows. */
interface CardFirst {
  readonly email: string;
  readonly text: Redacted.Redacted;
  /** It takes the place of an older card. */
  readonly replaces: boolean;
  readonly again: boolean;
}

/** Whether a card comes before the address goes. */
const needsCard = (left: Left) => left === "new-card" || left === "first-card";

/** Why a removal stopped: at the address, or at the new card. */
type Stopped =
  | { readonly at: "address"; readonly reason: Address.Reason }
  | { readonly at: "card"; readonly reason: NotebookKeys.Reason };

/**
 * A removal under way, in this screen's memory only: the card it makes first, what goes on after
 * "Kurz bestätigen", and why the last try stopped. After a restart the account stands where the last
 * step left it, and "Entfernen" goes on from there.
 */
export function useRemoval() {
  const [cardFirst, setCardFirst] = useState(Option.none<CardFirst>());
  const [after, setAfter] = useState(Option.none<{ readonly agreed: Option.Option<Agreed> }>());
  const [stopped, setStopped] = useState(Option.none<Stopped>());
  // The new card is written down, and the address still has to go, maybe after "Kurz bestätigen".
  const [ending, setEnding] = useState(false);

  return {
    cardFirst,
    setCardFirst,
    after,
    setAfter,
    stopped,
    setStopped,
    ending,
    setEnding,
  };
}

const by = (email: string) =>
  `Du meldest dich dann nicht mehr mit ${email} und deinem Passwort an, sondern`;

const notice = "An die Adresse geht noch ein letzter Hinweis.";

/** What the question before a removal says, by what stays (`WaysIn.withoutAddress`). */
const question = (email: string, left: Left): ReadonlyArray<string> => {
  switch (left) {
    case "new-card":
      return [
        "Deine Notfallkarte öffnet nur dein Notizbuch und meldet dich nicht an. Deshalb erstellst du zuerst eine neue. Deine alte Notfallkarte gilt dann nicht mehr.",
        `${by(email)} mit deiner neuen Notfallkarte. ${notice}`,
      ];
    case "passkey":
      return [`${by(email)} nur noch mit deinem Passkey. ${notice}`, WithoutCard.onlyPasskey];
    case "first-card":
      return [
        "Ohne E-Mail-Adresse brauchst du einen anderen Weg in dein Konto und dein Notizbuch. Deshalb erstellst du zuerst eine Notfallkarte.",
        `${by(email)} mit deiner Notfallkarte. ${notice}`,
      ];
    case "card":
      return [`${by(email)} mit deiner Notfallkarte. ${notice}`];
  }
};

/**
 * The confirmed address, with the ways to change it and take it off. An account whose card only
 * opens the notebook makes one that signs in first, in the same go: without the address the old one
 * would reach no account. Every step asks the server where the account stands and goes by that.
 */
function Confirmed({
  accountId,
  email,
  onChange,
  onRemoved,
}: {
  readonly accountId: string;
  readonly email: string;
  readonly onChange: () => void;
  readonly onRemoved: (staysBy: StaysBy) => void;
}) {
  const confirm = useConfirm();
  const [asked, ask] = useAtom(WaysInState.withoutAddress(accountId), { mode: "promiseExit" });
  const [made, makeCard] = useAtom(KeysState.createSignInCard(accountId), { mode: "promiseExit" });
  const [removed, remove] = useAtom(AddressState.remove, { mode: "promiseExit" });
  useEndsWithPage(WaysInState.withoutAddress(accountId));
  useEndsWithPage(KeysState.createSignInCard(accountId));
  const whileShown = useWhileShown();

  const { cardFirst, setCardFirst, after, setAfter, stopped, setStopped, ending, setEnding } =
    useRemoval();

  // The removal needs the notebook's new key first. Where only the passkey brings it, a password
  // would confirm nothing and the page would ask again. The notice above the tabs says why.
  const byPasskey = Option.exists(
    useAtomValue(WaysInState.unconfirmed(accountId)),
    (waits) => waits.byPasskey,
  );

  const halt = (why: Stopped) => {
    setEnding(false);
    setStopped(Option.some(why));
  };

  const stop = (reason: Address.Reason) => halt({ at: "address", reason });

  /** "Kurz bestätigen" where `exit` asks for it, and then on, or why it stops here. */
  const failed = (exit: Exit.Exit<unknown, unknown>, agreed: Option.Option<Agreed>) => {
    if (signInFirst(exit)) return setAfter(Option.some({ agreed }));

    return Option.match(keyReasonOfExit(exit), {
      onNone: () =>
        stop(
          exit.pipe(
            reasonOfExit,
            Option.getOrElse(() => "failed" as const),
          ),
        ),
      onSome: (reason) => halt({ at: "card", reason }),
    });
  };

  const agree = async (left: Left) => {
    const answer = await confirm.ask({
      title: "E-Mail-Adresse entfernen?",
      paragraphs: question(email, left),
      ...(needsCard(left) ? { proceed: "Weiter", harmless: true } : { proceed: "Entfernen" }),
    });

    return answer === "proceed" ? Option.some({ email, left }) : Option.none<Agreed>();
  };

  /**
   * Takes the address off, from wherever the account stands. A yes counts for what its question said
   * would be left: a sign-in or another device may have changed that since, and then it asks again.
   */
  const go = async (earlier: Option.Option<Agreed>) => {
    setStopped(Option.none());

    const asked = await ask();

    if (Exit.isFailure(asked)) return failed(asked, earlier);

    const left = asked.value;

    if (left === "none") return stop("last-way-in");

    // The student typed a card back that should sign in, and the server took it without a login.
    if (needsCard(left) && Option.exists(earlier, (yes) => yes.left === "card")) {
      return stop("new-card-first");
    }

    const agreed = Option.exists(earlier, (yes) => yes.left === left) ? earlier : await agree(left);

    if (Option.isNone(agreed)) return setEnding(false);

    if (!needsCard(left)) {
      const gone = await remove(agreed.value.email);

      if (Exit.isFailure(gone)) return failed(gone, agreed);

      return onRemoved(left === "card" ? "mit deiner Notfallkarte" : "mit deinem Passkey");
    }

    const card = await makeCard();

    if (Exit.isFailure(card)) return failed(card, agreed);

    if (!card.value.readBack) return stop("new-card-first");

    return setCardFirst(
      Option.some({
        email: agreed.value.email,
        text: card.value.text,
        replaces: left === "new-card",
        again: card.value.again,
      }),
    );
  };

  const busy = asked.waiting || made.waiting || removed.waiting;

  // The new card shows here alone, and a press on Profil's list would take it away, or end what follows.
  OnSecondPage.useWhole(Option.isSome(cardFirst) || ending);

  if (Option.isSome(cardFirst)) {
    const { email: agreedTo, text, replaces, again } = cardFirst.value;

    return (
      <>
        <OwnRoute options={StackOptions.overHero} />
        <ReadBackCard
          accountId={accountId}
          text={text}
          replaces={replaces}
          again={again}
          then={
            replaces
              ? "Deine alte gilt dann nicht mehr, und wir entfernen deine E-Mail-Adresse."
              : "Dann entfernen wir deine E-Mail-Adresse."
          }
          onDone={() => {
            // The card promised that the address goes next.
            setEnding(true);
            setCardFirst(Option.none());
            void go(Option.some({ email: agreedTo, left: "card" }));
          }}
        />
      </>
    );
  }

  return (
    <Step title="E-Mail-Adresse">
      <Lead>
        <EmailAddress address={email} variant="title2" weight="black" alone />
        <Text>
          Damit meldest du dich auch mit Passwort an. Hast du dein Passwort vergessen, tipp bei der
          Anmeldung auf „Passwort vergessen“. Vor einer Löschung wegen langer Nichtnutzung schreiben
          wir dir.
        </Text>
      </Lead>
      {Option.isSome(after) ? null : (
        <>
          <SettingsGroup>
            <SettingsRow first art={WayArt.pencil} title="Ändern" onPress={onChange} />
            <SettingsRow
              art={WayArt.mailOff}
              title="Entfernen"
              busy={busy}
              onPress={() => void go(Option.none())}
            />
          </SettingsGroup>
          {Option.match(stopped, {
            onNone: () => null,
            onSome: (why) =>
              why.at === "address" ? (
                <Problem reason={Option.some(why.reason)} />
              ) : (
                <KeyStop accountId={accountId} reason={Option.some(why.reason)} />
              ),
          })}
        </>
      )}
      {Option.isSome(after) ? (
        <ConfirmSignInAbove
          accountId={accountId}
          purpose={byPasskey ? "renews" : "address"}
          why={why.remove}
          onConfirmed={whileShown(() => {
            setAfter(Option.none());
            void go(after.value.agreed);
          })}
        />
      ) : null}
      {confirm.dialog}
    </Step>
  );
}

const styles = StyleSheet.create({
  lead: { gap: Tokens.space.sm, outlineOffset: Tokens.space.xs },
  links: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    columnGap: Tokens.space.xl,
  },
  removed: { flexDirection: "row", gap: Tokens.space.md, alignItems: "flex-start" },
  grow: { flex: 1 },
  savedUnder: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
