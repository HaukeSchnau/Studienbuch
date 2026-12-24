import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Field } from "@stu/ui/Field";
import { Text } from "@stu/ui/Text";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Keyboard } from "react-native";

import { useRunning } from "../../ui/useRunning.ts";
import type { AuthApi } from "../../infra/auth/AuthApi.ts";
import { ProblemText, reasonOf, useCredentials } from "../account/AccountForm.tsx";
import { ConfirmByCard } from "./ConfirmByCard.tsx";
import { KeysState } from "./KeysState.ts";

/**
 * "Kurz bestätigen": a new sign-in before a step that needs a fresh one
 * (`Keys.freshSignInMinutes`). `why` says which step and why it asks. It offers every way the
 * account has (`AuthApi.waysIn`), the first of them as the filled button. A Notfallkarte that signs
 * in shows beside a password too, as for an account that added an address later.
 */
export function ConfirmSignIn({
  accountId,
  why,
  onConfirmed,
}: {
  readonly accountId: string;
  readonly why: string;
  readonly onConfirmed: () => void;
}) {
  const ways = waysOf(useAtomValue(KeysState.waysIn(accountId)));

  return (
    <Card padded title="Kurz bestätigen">
      <Text variant="subhead">{why}</Text>
      {Option.match(ways, {
        onNone: () => null,
        onSome: ({ passkey, password, card }) => (
          <>
            {passkey ? <WithPasskey accountId={accountId} onConfirmed={onConfirmed} /> : null}
            {password ? (
              <WithPassword accountId={accountId} quiet={passkey} onConfirmed={onConfirmed} />
            ) : null}
            {card ? (
              <ConfirmByCard
                accountId={accountId}
                kind={passkey || password ? "quiet" : "filled"}
                onConfirmed={onConfirmed}
              />
            ) : null}
          </>
        ),
      })}
    </Card>
  );
}

// While the server is asked, nothing shows. If it can't say, every way shows.
const waysOf = (
  result: AsyncResult.AsyncResult<AuthApi.WaysIn, unknown>,
): Option.Option<AuthApi.WaysIn> =>
  AsyncResult.isInitial(result)
    ? Option.none()
    : Option.some(
        AsyncResult.getOrElse(result, () => ({ passkey: true, password: true, card: true })),
      );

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

function WithPassword({
  accountId,
  quiet,
  onConfirmed,
}: {
  readonly accountId: string;
  /** A passkey comes first, so this button steps back. */
  readonly quiet: boolean;
  readonly onConfirmed: () => void;
}) {
  const { email, setEmail, password, setPassword, passwordField, toPassword } = useCredentials();

  const [withPasswordResult, withPassword] = useAtom(KeysState.withPassword(accountId), {
    mode: "promiseExit",
  });

  const running = useRunning(KeysState.withPassword(accountId));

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
    </>
  );
}
