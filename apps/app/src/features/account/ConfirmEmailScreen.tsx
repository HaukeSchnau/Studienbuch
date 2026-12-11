import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Accounts } from "@stu/api/Accounts";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import { Keyboard, StyleSheet } from "react-native";

import { publicComputer } from "../../infra/device/public-computer.ts";
import { Account } from "./Account.ts";
import {
  Done,
  Form,
  OtherWay,
  PasskeyLead,
  ProblemText,
  reasonOf,
  reasonOfExit,
  Strong,
  useCredentials,
  useRunning,
} from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { CodeField, ResendCode, useCode, useForgetAnswer } from "./CodeField.tsx";
import { Steps } from "./Steps.ts";

/**
 * "Schau in dein Postfach": the six digits from the mail for the sign-up waiting for its code, also
 * after a reload or a restart. A confirmed address goes on to "Geschafft!"; back from there finds
 * this step empty while that session is kept or ends.
 */
export function ConfirmEmailScreen() {
  const confirmed = AccountState.useConfirmed();

  return AsyncResult.match(useAtomValue(AccountState.signingUp), {
    onInitial: () => null,
    onFailure: () => <Redirect href="/aktivieren" />,
    onSuccess: ({ value }) =>
      Option.match(value, {
        onSome: (waiting) => <CodeEntry key={waiting.email} waiting={waiting} />,
        onNone: () => (Option.isSome(confirmed) ? null : <Redirect href="/aktivieren" />),
      }),
  });
}

function CodeEntry({ waiting }: { readonly waiting: Account.SigningUp }) {
  const router = useRouter();
  const { email } = waiting;
  const [result, confirm] = useAtom(AccountState.confirmEmail, { mode: "promiseExit" });
  const confirming = useRunning(AccountState.confirmEmail);
  const forgetResult = useForgetAnswer(AccountState.confirmEmail);
  const [checked, check] = useAtom(AccountState.confirmBySignIn, { mode: "promiseExit" });
  const checking = useRunning(AccountState.confirmBySignIn);
  const forgetCheck = useForgetAnswer(AccountState.confirmBySignIn);
  const { password, setPassword } = useCredentials();
  const [resent, sendCode] = useAtom(AccountState.sendCode, { mode: "promiseExit" });
  const cancel = useAtomSet(AccountState.cancelSignUp);
  const keepReservation = useAtomSet(Steps.reservation);
  const keepEmail = useAtomSet(Steps.signUpEmail);
  const keepCode = useAtomSet(Steps.accessCode);

  const forgetAnswers = () => {
    forgetResult();
    forgetCheck();
  };

  const code = useCode(forgetAnswers);

  // After a reload or a restart the device no longer holds the password it signed up with.
  const asksPassword = Option.isNone(waiting.password);
  const complete = code.complete && (!asksPassword || password.length > 0);

  // The last confirmation got no answer, so its code may be spent on a confirmed address: signing
  // in with the password tells, and works either way. A changed code or password asks again.
  const unanswered = Option.contains(reasonOf(result), "confirm-unanswered");

  const confirmed = () => {
    keepReservation(Option.none());
    keepEmail(Option.none());
    keepCode(Option.none());
    router.push("/geschafft");
  };

  const submit = async () => {
    if (!complete || confirming()) return;

    Keyboard.dismiss();
    forgetCheck();

    const exit = await confirm({
      email,
      code: code.value,
      password: asksPassword ? password : undefined,
    });

    if (Exit.isSuccess(exit)) confirmed();
  };

  const signIn = async () => {
    if (checking()) return;

    Keyboard.dismiss();

    const exit = await check({ email, password: asksPassword ? password : undefined });

    if (Exit.isSuccess(exit)) confirmed();
    // Not confirmed yet: back to the code, which may still confirm the address.
    else if (Option.contains(reasonOfExit(exit), "not-confirmed")) forgetResult();
  };

  // Another address, or this one with a typo fixed, takes the same code's reservation back to
  // "Konto erstellen", which shows this address to correct.
  const otherAddress = () => {
    keepReservation(Option.some(waiting.reservation));
    keepEmail(Option.some(email));
    router.dismissTo("/konto-erstellen");
    cancel();
  };

  return (
    <>
      <Done title="Schau in dein Postfach">
        Wir haben einen Code an <Strong>{email}</Strong> geschickt. Er gilt {Accounts.codeMinutes}{" "}
        Minuten.
      </Done>
      <Form>
        <CodeField value={code.value} onChangeText={code.set} />
        {asksPassword ? (
          <Field
            pill
            label="Passwort"
            hint={Account.sentence["password-needed"]}
            invalid={Option.contains(reasonOf(result), "password-mismatch")}
            value={password}
            onChangeText={(text) => {
              setPassword(text);
              forgetAnswers();
            }}
            autoComplete="current-password"
            textContentType="password"
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            returnKeyType="go"
            onSubmitEditing={() => void (unanswered ? signIn() : submit())}
          />
        ) : null}
        <ProblemText reason={Option.orElse(reasonOf(checked), () => reasonOf(result))} />
        {unanswered ? (
          <Button
            kind="action"
            label="Mit Passwort anmelden"
            block
            disabled={asksPassword && password.length === 0}
            busy={checked.waiting}
            onPress={() => void signIn()}
          />
        ) : (
          <Button
            kind="action"
            label="Bestätigen"
            block
            disabled={!complete}
            busy={result.waiting}
            onPress={() => void submit()}
          />
        )}
        <ResendCode
          result={resent}
          send={() => sendCode(email).then(Exit.isSuccess)}
          onSent={() => {
            code.clear();
            forgetAnswers();
          }}
        />
        <Button
          kind="secondary"
          label="Andere E-Mail-Adresse verwenden"
          block
          onPress={otherAddress}
        />
      </Form>
      <OtherWay
        label="Abbrechen"
        href="/aktivieren"
        back
        onPress={() => {
          keepReservation(Option.none());
          keepEmail(Option.none());
          keepCode(Option.none());
          cancel();
        }}
      />
    </>
  );
}

/**
 * "Geschafft!": the confirmed session waits here for a passkey or "Später". Leaving any other way
 * counts as "Später", except on a public computer, where it ends the session.
 */
export function PasskeyOfferScreen() {
  return Option.match(AccountState.useConfirmed(), {
    onNone: () => <Redirect href="/aktivieren" />,
    onSome: ({ email }) => <PasskeyOffer key={email} email={email} />,
  });
}

function PasskeyOffer({ email }: { readonly email: string }) {
  const { color } = Theme.useTheme();
  const [result, finish] = useAtom(AccountState.finish, { mode: "promiseExit" });
  const offDevice = useAtomValue(publicComputer);
  const attempting = AccountState.useAttempting();

  AccountState.useLaterOnLeave(email);

  return (
    <>
      <AuthHeading>Geschafft!</AuthHeading>
      <Form>
        <PasskeyLead>
          {offDevice
            ? "Mit einem Passkey auf deinem Handy oder einem Sicherheitsschlüssel meldest du dich künftig ohne Passwort an. Dieser Computer speichert ihn nicht."
            : "Mit einem Passkey meldest du dich künftig mit Face ID, deinem Fingerabdruck oder der Geräte-PIN an. Ein Passwort brauchst du dann nicht mehr."}
        </PasskeyLead>
        <ProblemText reason={reasonOf(result)} />
        <Button
          kind="action"
          label="Passkey anlegen"
          block
          busy={result.waiting}
          disabled={attempting}
          onPress={() => void finish({ email, withPasskey: true })}
        />
        <Button
          kind="secondary"
          label="Später"
          block
          disabled={attempting}
          onPress={() => void finish({ email, withPasskey: false })}
        />
        {/* A public computer starts no notebook key, so there is nothing to secure there yet. */}
        {offDevice ? null : (
          <Text variant="subhead" style={[styles.later, { color: color.inkSoft }]}>
            Ohne Passkey hängt dein Notizbuch an diesem Gerät. Im nächsten Schritt sicherst du es
            mit einer Notfallkarte.
          </Text>
        )}
      </Form>
    </>
  );
}

const styles = StyleSheet.create({
  later: { textAlign: "center" },
});
