import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Field } from "@stu/ui/Field";
import { Fold } from "@stu/ui/Fold";
import { Heading } from "@stu/ui/Heading";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { Keyboard, StyleSheet, View } from "react-native";

import { Links } from "../../ui/Links.ts";
import { useRunning } from "../../ui/useRunning.ts";
import type { AuthApi } from "../../infra/auth/AuthApi.ts";
import { ProblemText, reasonOf, useCredentials } from "../account/AccountForm.tsx";
import { Steps } from "../account/Steps.ts";
import { ConfirmByCard } from "./ConfirmByCard.tsx";
import { KeysState } from "./KeysState.ts";
import { KeyProblem, keyReasonOf } from "./KeysUi.tsx";
import { NewPasswordWait } from "./NewPasswordWait.ts";

interface ConfirmProps {
  readonly accountId: string;
  readonly purpose: NewPasswordWait.Purpose;
  /** Which step it is for, and why that asks. */
  readonly why: string;
  readonly onConfirmed: () => void;
}

/**
 * "Kurz bestätigen": a new sign-in before a step that needs a fresh one
 * (`Keys.freshSignInMinutes`). It offers every way the account has (`AuthApi.waysIn`), the first of
 * them as the filled button. A Notfallkarte that signs in shows beside a password too, as for an
 * account that added an address later.
 */
export function ConfirmSignIn(props: ConfirmProps) {
  return (
    <Card padded title={title}>
      <Ways {...props} />
    </Card>
  );
}

/** `ConfirmSignIn` without its card, where it stands on the page from the start. */
export function ConfirmSignInAbove(props: ConfirmProps) {
  return (
    <View style={styles.here}>
      <Title />
      <Ways {...props} />
    </View>
  );
}

function Title() {
  return (
    <Heading variant="title2" weight="black" accessibilityRole="header" aria-level={2}>
      {title}
    </Heading>
  );
}

/**
 * `ConfirmSignIn` without its card, where it unfolds on the page in place of the button that was
 * pressed. Its title takes the focus that button had.
 */
export function ConfirmSignInHere({
  onCancel,
  ...props
}: ConfirmProps & { readonly onCancel: () => void }) {
  const heading = useFocusOnMount();

  return (
    <Fold open arrives>
      <View style={styles.here}>
        <View ref={heading} tabIndex={-1}>
          <Title />
        </View>
        <Ways {...props} />
        <Link label="Abbrechen" onPress={onCancel} />
      </View>
    </Fold>
  );
}

const title = "Kurz bestätigen";

function Ways({ accountId, purpose, why, onConfirmed }: ConfirmProps) {
  const asked = useAtomValue(KeysState.waysIn(accountId));
  const ways = waysOf(asked);
  const until = AsyncResult.value(useAtomValue(KeysState.newPasswordUntil(accountId)));
  const waits = purpose !== "signs-in" && Option.isSome(Option.flatten(until));

  return (
    <>
      <Text variant="subhead">{why}</Text>
      {Option.match(ways, {
        onNone: () => null,
        onSome: ({ passkey, password, card }) => (
          <>
            {passkey ? <WithPasskey accountId={accountId} onConfirmed={onConfirmed} /> : null}
            {password ? (
              <PasswordOrWait
                accountId={accountId}
                purpose={purpose}
                passkey={passkey}
                sooner={AsyncResult.getOrElse(asked, () => ({ passkey: false, card: false }))}
                onConfirmed={onConfirmed}
              />
            ) : null}
            {card ? (
              <ConfirmByCard
                accountId={accountId}
                kind={passkey || (password && !waits) ? "quiet" : "filled"}
                onConfirmed={onConfirmed}
              />
            ) : null}
          </>
        ),
      })}
    </>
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

/**
 * The password, or from when it counts: whoever holds an unlocked phone could reset it with the
 * phone's mail app, so a new one confirms nothing for a day.
 */
function PasswordOrWait({
  purpose,
  sooner,
  ...props
}: Parameters<typeof WithPassword>[0] & {
  readonly purpose: NewPasswordWait.Purpose;
  /** Only what the server said, though every way shows when it didn't answer. */
  readonly sooner: NewPasswordWait.Sooner;
}) {
  const waits = useAtomValue(KeysState.newPasswordUntil(props.accountId));

  if (purpose === "signs-in") return <WithPassword {...props} />;

  if (purpose === "renews") return null;

  if (AsyncResult.isInitial(waits)) return null;

  const help = helpWith[purpose];

  return waits.pipe(
    AsyncResult.value,
    Option.flatten,
    Option.match({
      onNone: () => <WithPassword {...props} />,
      onSome: (wait) => (
        <>
          <Text variant="subhead">{NewPasswordWait.sentence(purpose, wait, sooner)}</Text>
          {help === undefined ? null : (
            <Link label="Hilfe holen" {...Links.press(Links.mail(help))} />
          )}
        </>
      ),
    }),
  );
}

/** The mail "Hilfe holen" starts, for the steps a thief may be ahead in. */
const helpWith: Partial<Record<NewPasswordWait.Purpose, string>> = {
  removes: "Ich kann gerade keinen Weg in mein Notizbuch entfernen",
  address: "Ich kann meine E-Mail-Adresse gerade nicht ändern oder entfernen",
};

function WithPassword({
  accountId,
  passkey,
  onConfirmed,
}: {
  readonly accountId: string;
  /** Whether the account has one. It comes first, so this button steps back. */
  readonly passkey: boolean;
  readonly onConfirmed: () => void;
}) {
  const { email, setEmail, password, setPassword, passwordField, toPassword } = useCredentials();

  const [withPasswordResult, withPassword] = useAtom(KeysState.withPassword(accountId), {
    mode: "promiseExit",
  });

  const running = useRunning(KeysState.withPassword(accountId));
  const router = useRouter();
  const keepSentTo = useAtomSet(Steps.resetSentTo);
  const [asked, ask] = useAtom(KeysState.requestPasswordReset(accountId), { mode: "promiseExit" });

  const forgot = async () => {
    if (asked.waiting) return;
    const exit = await ask();

    if (Exit.isFailure(exit)) return;
    keepSentTo(Option.some(exit.value));
    router.push("/passwort-zuruecksetzen");
  };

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
        kind={passkey ? "quiet" : "filled"}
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

const styles = StyleSheet.create({
  here: { gap: Tokens.space.lg },
});
