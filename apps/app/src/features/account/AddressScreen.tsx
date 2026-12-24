import { useAtom, useAtomRefresh, useAtomSet } from "@effect/atom-react";
import { Accounts } from "@stu/api/Accounts";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Cause from "effect/Cause";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Redirect, useRouter } from "expo-router";
import { useState, type ReactNode } from "react";
import { Keyboard, StyleSheet, TextInput, View } from "react-native";

import { Dates } from "../../ui/Dates.ts";
import { HeroScreen } from "../../ui/HeroScreen.tsx";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { ConfirmSignIn } from "../keys/ConfirmSignIn.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { ProblemBox, useCredentials, useRunning } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { Address } from "./Address.ts";
import { ReadAddress } from "./AddressRow.tsx";
import { AddressState } from "./AddressState.ts";
import { CodeField, ResendCode, useCode, useForgetAnswer, useUnanswered } from "./CodeField.tsx";

/**
 * "E-Mail-Adresse", behind Profil: adding an address to an account that signed up without one,
 * changing it and taking it off (ADR 0050). The mailed code and, for an account without one, the
 * password confirm it in one step. Every step needs the server, and none touches the notebook.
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

/**
 * The address typed for the next code, and whether it replaces the one the account has, in this
 * screen's memory only. "Andere Adresse" brings the waiting one back here to correct.
 */
export function useTypedAddress() {
  const [email, setEmail] = useState("");
  const [replacing, setReplacing] = useState(false);

  return {
    email,
    setEmail,
    replacing,
    replace: () => setReplacing(true),
    done: () => {
      setReplacing(false);
      setEmail("");
    },
  };
}

/**
 * What a step runs again once "Kurz bestätigen" made the sign-in fresh, in its memory only: its name,
 * or the address whose removal the student agreed to.
 */
export function useAfterSignIn<Again extends string>() {
  return useState(Option.none<Again>());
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
        <Confirmed accountId={accountId} email={email} onChange={typed.replace} />
      ),
  });
}

const why = {
  add: "Bevor du eine E-Mail-Adresse hinzufügst, bestätige kurz, dass du es bist.",
  change: "Bevor du deine E-Mail-Adresse änderst, bestätige kurz, dass du es bist.",
  remove: "Bevor du deine E-Mail-Adresse entfernst, bestätige kurz, dass du es bist.",
};

function Step({ title, children }: { readonly title: string; readonly children?: ReactNode }) {
  return (
    <HeroScreen title={title} back="/profil">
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

/** Why the last run of a step failed, under its button. A sign-in it needs shows as its own card. */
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

const reasonIn = <E,>(cause: Cause.Cause<E>) =>
  Option.flatMap(Cause.findErrorOption(cause), (error) =>
    isProblem(error) ? Option.some(error.reason) : Option.none(),
  );

const reasonOf = (result: AsyncResult.AsyncResult<unknown, unknown>) =>
  AsyncResult.isFailure(result) ? reasonIn(result.cause) : Option.none();

const reasonOfExit = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? reasonIn(exit.cause) : Option.none();

const signInFirst = (exit: Exit.Exit<unknown, unknown>) =>
  Option.exists(reasonOfExit(exit), Address.needsSignIn);

/** The server didn't say what the address is. An ended session signs in again first. */
function Unanswered({ accountId }: { readonly accountId: string }) {
  const readAgain = useAtomRefresh(AddressState.reading);
  const ended = AccountState.useAccess() === "ended";

  return (
    <Step title="E-Mail-Adresse">
      {ended ? (
        <ConfirmSignIn accountId={accountId} why={why.add} onConfirmed={readAgain} />
      ) : (
        <Card padded>
          <Lead>
            <Text>{Address.sentence.offline}</Text>
          </Lead>
          <Link label="Noch einmal" onPress={readAgain} />
        </Card>
      )}
    </Step>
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
      <Card padded>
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
      </Card>
      {Option.isSome(after) ? (
        <ConfirmSignIn
          accountId={accountId}
          why={reasonToConfirm}
          onConfirmed={() => {
            setAfter(Option.none());
            void submit();
          }}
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
  const router = useRouter();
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
        <ConfirmSignIn
          accountId={accountId}
          why={asksPassword ? why.add : why.change}
          onConfirmed={() => {
            setAfter(Option.none());

            if (after.value === "confirm") void submit();
            else void sendAgain().then((went) => (went ? newCode() : undefined));
          }}
        />
      </Step>
    );
  }

  return (
    <Step title="Schau in dein Postfach">
      <Card padded>
        <Lead>
          <Text>
            Wir haben einen Code an <Text weight="bold">{email}</Text> geschickt. Er gilt{" "}
            {Accounts.codeMinutes} Minuten.
          </Text>
          <Text variant="subhead">{`Dein Code gilt bis ${Dates.time(Address.validUntil(waiting))}.`}</Text>
        </Lead>
        <CodeField value={code.value} onChangeText={code.set} />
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
              Navigate.back(router, "/profil");
            }}
          />
        </View>
      </Card>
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

function Confirmed({
  accountId,
  email,
  onChange,
}: {
  readonly accountId: string;
  readonly email: string;
  readonly onChange: () => void;
}) {
  const confirm = useConfirm();
  const [removed, remove] = useAtom(AddressState.remove, { mode: "promiseExit" });
  const [after, setAfter] = useAfterSignIn<string>();

  const run = async (agreed: string) => {
    if (signInFirst(await remove(agreed))) setAfter(Option.some(agreed));
  };

  const press = async () => {
    const answer = await confirm.ask({
      title: "E-Mail-Adresse entfernen?",
      paragraphs: [
        `Du meldest dich dann nicht mehr mit ${email} und deinem Passwort an, sondern mit deiner Notfallkarte oder deinem Passkey. An die Adresse geht noch ein letzter Hinweis.`,
      ],
      proceed: "Entfernen",
    });

    if (answer === "proceed") await run(email);
  };

  return (
    <Step title="E-Mail-Adresse">
      <Card padded>
        <Lead>
          <Text variant="title2" selectable>
            {email}
          </Text>
          <Text>
            Damit meldest du dich auch mit Passwort an. Hast du dein Passwort vergessen, tipp bei
            der Anmeldung auf „Passwort vergessen“. Vor einer Löschung wegen langer Nichtnutzung
            schreiben wir dir.
          </Text>
        </Lead>
        {Option.isSome(after) ? null : (
          <>
            <Button label="Ändern" kind="quiet" block onPress={onChange} />
            <Button
              label="Entfernen"
              kind="danger"
              block
              busy={removed.waiting}
              onPress={() => void press()}
            />
            <Problem reason={reasonOf(removed)} />
          </>
        )}
      </Card>
      {Option.isSome(after) ? (
        <ConfirmSignIn
          accountId={accountId}
          why={why.remove}
          onConfirmed={() => {
            setAfter(Option.none());
            void run(after.value);
          }}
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
  savedUnder: { position: "absolute", width: 1, height: 1, opacity: 0 },
});
