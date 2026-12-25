import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Accounts } from "@stu/api/Accounts";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import type { ReactNode } from "react";
import { Keyboard } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { PublicComputerChoice } from "../keys/PublicComputerChoice.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import type { Account } from "./Account.ts";
import {
  Done,
  Form,
  OtherWay,
  ProblemText,
  reasonOf,
  reasonOfExit,
  Strong,
  useCredentials,
} from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { CodeField, ResendCode, useCode, useForgetAnswer, useUnanswered } from "./CodeField.tsx";
import { Steps } from "./Steps.ts";

/** A sign-in, whichever runtime it runs in: `reasonOf` reads the account's own problems. */
type Run<Sent> = Atom.AtomResultFn<Sent, void, Account.Problem | { readonly _tag: string }>;

/** Where the screen runs: before a sign-in, or on a signed-in device from "Kurz bestätigen". */
interface Where {
  readonly reset: Run<{ readonly email: string; readonly code: string; readonly password: string }>;
  readonly signIn: Run<{ readonly email: string; readonly password: string }>;
  /** What the new password means for the notebook here. */
  readonly notebook: string;
  /** The way back without a new password. */
  readonly back: ReactNode;
  readonly onSignedIn?: () => void;
}

const signedOut: Where = {
  reset: AccountState.resetPassword,
  signIn: AccountState.signInAfterReset,
  notebook:
    "Ein neues Passwort öffnet dein Notizbuch nicht. Danach entsperrst du es auf diesem Gerät mit deinem Passkey oder deiner Notfallkarte.",
  back: <OtherWay label="Zurück zur Anmeldung" href="/anmelden" back />,
};

/**
 * "Passwort vergessen?", the old web's screen with a code instead of a link: the address first,
 * then, once the mail is on its way, the code and a new password in the same card, also after a
 * reload. A new password doesn't touch the notebook's key, so nothing on any device is lost.
 */
export function ForgotPasswordScreen() {
  return <Reset where={signedOut} />;
}

/**
 * The same on a device that is signed in, for a student whom "Kurz bestätigen" asks for a password
 * they forgot. The reset ends every session and signs this device in again, which keeps its key.
 */
export function ForgotPasswordHere() {
  const router = useRouter();
  const account = KeysState.useAccountId();
  const sentTo = useAtomValue(Steps.resetSentTo);

  // "Kurz bestätigen" waits below, unless the page was loaded anew.
  const leave = () =>
    router.canGoBack() ? router.back() : router.replace("/notizbuch-schluessel");

  const back = <Button kind="quiet" label="Abbrechen" block onPress={leave} />;

  return (
    <AuthShell>
      {/* "Kurz bestätigen" had the code mailed. Without its address there is nothing to enter. */}
      {Option.match(Option.all([account, sentTo]), {
        onNone: () => back,
        onSome: ([accountId, email]) => (
          <NewPassword
            email={email}
            where={{
              reset: KeysState.resetPassword(accountId),
              signIn: KeysState.signInAfterReset(accountId),
              notebook:
                "Dein Notizbuch bleibt auf diesem Gerät offen. Auf deinen anderen Geräten meldest du dich danach neu an.",
              back,
              onSignedIn: leave,
            }}
          />
        ),
      })}
    </AuthShell>
  );
}

function Reset({ where }: { readonly where: Where }) {
  return Option.match(useAtomValue(Steps.resetSentTo), {
    onNone: () => <Address back={where.back} />,
    onSome: (email) => <NewPassword email={email} where={where} />,
  });
}

function Address({ back }: { readonly back: ReactNode }) {
  const typed = Option.getOrElse(useAtomValue(Steps.forgotten), () => "");
  const { email, setEmail } = useCredentials(typed);
  const [sent, request] = useAtom(AccountState.requestPasswordReset, { mode: "promiseExit" });
  const sending = useRunning(AccountState.requestPasswordReset);
  const keep = useAtomSet(Steps.resetSentTo);

  const submit = async () => {
    if (sending()) return;

    Keyboard.dismiss();

    const exit = await request(email.trim());

    if (Exit.isSuccess(exit)) keep(Option.some(email.trim()));
  };

  return (
    <>
      <AuthHeading>Passwort vergessen?</AuthHeading>
      <Form>
        <Field
          pill
          label="E-Mail-Adresse"
          value={email}
          onChangeText={setEmail}
          invalid={Option.contains(reasonOf(sent), "invalid-email")}
          autoComplete="email"
          textContentType="username"
          keyboardType="email-address"
          inputMode="email"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => void submit()}
        />
        <ProblemText reason={reasonOf(sent)} />
        <Button
          kind="action"
          label={sent.waiting ? "Wird geschickt …" : "Code schicken"}
          block
          disabled={email.trim() === ""}
          busy={sent.waiting}
          onPress={() => void submit()}
        />
      </Form>
      {back}
    </>
  );
}

/**
 * The code and the new password. Asking for another code stays here, and when the server refuses
 * that, as offline or after too many requests, the reason shows under the link. Saving signs in,
 * so the choice of a public computer shows here as on "Anmelden". A signed-out device holds no
 * notebook key, so the home it lands on is locked, and this step says so first.
 */
function NewPassword({ email, where }: { readonly email: string; readonly where: Where }) {
  const { color } = Theme.useTheme();
  const [result, reset] = useAtom(where.reset, { mode: "promiseExit" });
  const [checked, check] = useAtom(where.signIn, { mode: "promiseExit" });
  const keepSentTo = useAtomSet(Steps.resetSentTo);
  const keepTyped = useAtomSet(Steps.forgotten);
  const forgetResult = useForgetAnswer(where.reset);
  const forgetCheck = useForgetAnswer(where.signIn);

  const forgetAnswers = () => {
    forgetResult();
    forgetCheck();
  };

  const code = useCode(forgetAnswers);
  const { password, setPassword } = useCredentials();
  const [resent, request] = useAtom(AccountState.requestPasswordReset, { mode: "promiseExit" });
  const short = password.length < Accounts.minPasswordLength;
  const complete = code.complete && !short;
  const attempting = AccountState.useAttempting();
  const saving = AccountState.useSigningIn(result);
  const signingIn = AccountState.useSigningIn(checked);

  // A save without an answer, or whose sign-in failed, may have spent its code on the new
  // password: signing in with the password it sent tells, and works either way.
  const unanswered = useUnanswered<string>();
  const offering = Option.isSome(unanswered.sent);

  const reason = Option.orElse(reasonOf(checked), () =>
    Option.orElse(reasonOf(result), () =>
      offering ? Option.some<Account.Reason>("reset-unanswered") : Option.none(),
    ),
  );

  // Signed in: the address leaves memory.
  const done = () => {
    keepSentTo(Option.none());
    keepTyped(Option.none());
    where.onSignedIn?.();
  };

  const submit = async () => {
    if (!complete || attempting) return;

    Keyboard.dismiss();
    forgetCheck();

    const sent = password;
    const exit = await reset({ email, code: code.value, password: sent });

    if (Exit.isSuccess(exit)) done();
    else if (Option.contains(reasonOfExit(exit), "reset-unanswered")) unanswered.keep(sent);
  };

  const signIn = async () => {
    if (attempting || Option.isNone(unanswered.sent)) return;

    Keyboard.dismiss();

    const exit = await check({ email, password: unanswered.sent.value });

    if (Exit.isSuccess(exit)) done();
    // Not saved: the code may still set the password.
    else if (Option.contains(reasonOfExit(exit), "not-reset")) unanswered.settle();
  };

  return (
    <>
      <Done title="Unterwegs zu dir">
        Falls ein Konto zu <Strong>{email}</Strong> gehört, haben wir einen Code geschickt. Er gilt{" "}
        {Accounts.codeMinutes} Minuten.
      </Done>
      <Form>
        {/* A signed-in device made this choice when it signed in. */}
        {where === signedOut ? <PublicComputerChoice /> : null}
        <CodeField value={code.value} onChangeText={code.set} />
        <Field
          pill
          label="Neues Passwort"
          hint={`Mindestens ${Accounts.minPasswordLength} Zeichen.`}
          counter={
            short && password.length > 0
              ? { count: password.length, limit: Accounts.minPasswordLength }
              : undefined
          }
          value={password}
          onChangeText={setPassword}
          autoComplete="new-password"
          textContentType="newPassword"
          passwordRules={`minlength: ${Accounts.minPasswordLength};`}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="go"
          onSubmitEditing={() => void (offering ? signIn() : submit())}
        />
        <Text variant="subhead" style={{ color: color.inkSoft }}>
          {where.notebook}
        </Text>
        <ProblemText reason={reason} />
        {offering ? (
          <Button
            kind="action"
            label="Mit neuem Passwort anmelden"
            block
            disabled={attempting}
            busy={signingIn}
            onPress={() => void signIn()}
          />
        ) : (
          <Button
            kind="action"
            label="Passwort speichern"
            block
            disabled={!complete || attempting}
            busy={saving}
            onPress={() => void submit()}
          />
        )}
        {/* A spent code's address gets no new one, so only the sign-in tells, or leaving ends it. */}
        <ResendCode
          result={resent}
          send={() => request(email).then(Exit.isSuccess)}
          onSent={() => {
            code.clear();
            forgetAnswers();
          }}
          hidden={offering}
        />
      </Form>
      {where.back}
    </>
  );
}
