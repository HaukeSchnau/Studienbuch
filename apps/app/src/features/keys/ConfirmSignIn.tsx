import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import { Keyboard } from "react-native";

import { Links } from "../../ui/Links.ts";
import { useRunning } from "../../ui/useRunning.ts";
import type { AuthApi } from "../../infra/auth/AuthApi.ts";
import { ProblemText, reasonOf, useCredentials } from "../account/AccountForm.tsx";
import { Steps } from "../account/Steps.ts";
import { ConfirmByCard } from "./ConfirmByCard.tsx";
import { KeysState } from "./KeysState.ts";
import { KeyProblem, keyReasonOf } from "./KeysUi.tsx";
import { NewPasswordWait } from "./NewPasswordWait.ts";

/**
 * "Kurz bestätigen": a new sign-in before a step that needs a fresh one
 * (`Keys.freshSignInMinutes`). `why` says which step and why it asks. It offers only the ways the
 * account has (`AuthApi.waysIn`): an account without a password has no address, and its
 * Notfallkarte signs it in.
 */
export function ConfirmSignIn({
  accountId,
  purpose,
  why,
  onConfirmed,
}: {
  readonly accountId: string;
  readonly purpose: NewPasswordWait.Purpose;
  readonly why: string;
  readonly onConfirmed: () => void;
}) {
  const ways = waysOf(useAtomValue(KeysState.waysIn(accountId)));

  return (
    <Card padded title="Kurz bestätigen">
      <Text variant="subhead">{why}</Text>
      {Option.match(ways, {
        onNone: () => null,
        onSome: ({ passkey, password }) => (
          <>
            {passkey ? <WithPasskey accountId={accountId} onConfirmed={onConfirmed} /> : null}
            {password ? (
              <PasswordOrWait
                accountId={accountId}
                purpose={purpose}
                quiet={passkey}
                onConfirmed={onConfirmed}
              />
            ) : (
              <ConfirmByCard
                accountId={accountId}
                kind={passkey ? "quiet" : "filled"}
                onConfirmed={onConfirmed}
              />
            )}
          </>
        ),
      })}
    </Card>
  );
}

// While the server is asked, nothing shows. If it can't say, both ways show, as before it could.
const waysOf = (
  result: AsyncResult.AsyncResult<AuthApi.WaysIn, unknown>,
): Option.Option<AuthApi.WaysIn> =>
  AsyncResult.isInitial(result)
    ? Option.none()
    : Option.some(AsyncResult.getOrElse(result, () => ({ passkey: true, password: true })));

const confirmedBy = (onConfirmed: () => void) => (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) onConfirmed();
};

function WithPasskey({
  accountId,
  onConfirmed,
}: {
  readonly accountId: string;
  readonly onConfirmed: () => void;
}) {
  const [passkey, withPasskey] = useAtom(KeysState.confirmWithPasskey(accountId), {
    mode: "promiseExit",
  });

  return (
    <>
      <Button
        label="Mit Passkey bestätigen"
        block
        busy={passkey.waiting}
        onPress={() => void withPasskey().then(confirmedBy(onConfirmed))}
      />
      <ProblemText reason={reasonOf(passkey)} />
    </>
  );
}

/**
 * The password, or from when it counts: whoever holds an unlocked phone could reset it with the
 * phone's mail app, so a new one adds and removes no way in for a day.
 */
function PasswordOrWait(props: Parameters<typeof WithPassword>[0]) {
  const { purpose } = props;
  const waits = useAtomValue(KeysState.newPasswordUntil(props.accountId));

  if (purpose === "other") return <WithPassword {...props} />;

  if (AsyncResult.isInitial(waits)) return null;

  return waits.pipe(
    AsyncResult.value,
    Option.flatten,
    Option.match({
      onNone: () => <WithPassword {...props} />,
      onSome: ({ until, now }) => (
        <>
          <Text variant="subhead">{NewPasswordWait.sentence(purpose, until, now)}</Text>
          {purpose === "removes" ? <Link label="Hilfe holen" {...Links.press(support)} /> : null}
        </>
      ),
    }),
  );
}

const support = Links.mail("Ich kann gerade keinen Weg in mein Notizbuch entfernen");

function WithPassword({
  accountId,
  purpose,
  quiet,
  onConfirmed,
}: {
  readonly accountId: string;
  readonly purpose: NewPasswordWait.Purpose;
  /** A passkey comes first, so this button steps back. */
  readonly quiet: boolean;
  readonly onConfirmed: () => void;
}) {
  const { email, setEmail, password, setPassword, passwordField, toPassword } = useCredentials();

  const [withPasswordResult, withPassword] = useAtom(KeysState.withPassword(accountId), {
    mode: "promiseExit",
  });

  const running = useRunning(KeysState.withPassword(accountId));
  const router = useRouter();
  const keepSentTo = useAtomSet(Steps.resetSentTo);
  const [reset, forgetReset] = useAtom(KeysState.resetPassword(accountId));
  const [checked, forgetChecked] = useAtom(KeysState.signInAfterReset(accountId));

  const confirmed = () => {
    // Used once: the same step may ask again later, for a sign-in that got old.
    forgetReset(Atom.Reset);
    forgetChecked(Atom.Reset);
    onConfirmed();
  };

  const [asked, ask] = useAtom(KeysState.requestPasswordReset(accountId), { mode: "promiseExit" });

  const forgot = async () => {
    if (asked.waiting) return;
    const exit = await ask();

    if (Exit.isFailure(exit)) return;
    keepSentTo(Option.some(exit.value));
    router.push("/passwort-zuruecksetzen");
  };

  // The new password signed this device in a moment ago, which is all the step asks for.
  if (purpose === "other" && (AsyncResult.isSuccess(reset) || AsyncResult.isSuccess(checked))) {
    return (
      <>
        <Text variant="subhead">Dein neues Passwort ist gespeichert.</Text>
        <Button label="Weiter" block onPress={confirmed} />
      </>
    );
  }

  // The keyboard's submit isn't disabled with the button, and a second call of the running atom
  // would answer both with "busy".
  const submit = () => {
    if (running()) return;

    Keyboard.dismiss();
    void withPassword({ email, password }).then(confirmedBy(onConfirmed));
  };

  return (
    <>
      <Field
        label="E-Mail-Adresse"
        value={email}
        onChangeText={setEmail}
        autoComplete="email"
        textContentType="username"
        keyboardType="email-address"
        inputMode="email"
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="next"
        submitBehavior="submit"
        onSubmitEditing={toPassword}
      />
      <Field
        ref={passwordField}
        label="Passwort"
        value={password}
        onChangeText={setPassword}
        autoComplete="current-password"
        textContentType="password"
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={submit}
      />
      <ProblemText reason={reasonOf(withPasswordResult)} />
      <Button
        label="Mit Passwort bestätigen"
        kind={quiet ? "quiet" : "filled"}
        block
        busy={withPasswordResult.waiting}
        onPress={submit}
      />
      <Link label="Passwort vergessen?" variant="subhead" onPress={() => void forgot()} />
      <ProblemText reason={reasonOf(asked)} />
      <KeyProblem reason={keyReasonOf(asked)} />
    </>
  );
}
