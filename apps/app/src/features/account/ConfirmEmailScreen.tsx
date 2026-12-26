import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Accounts } from "@stu/api/Accounts";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Text } from "@stu/ui/Text";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useRouter } from "expo-router";
import { Keyboard, StyleSheet, View } from "react-native";

import { publicComputer } from "../../infra/device/public-computer.ts";
import { KeyRing } from "../../ui/KeyRing.tsx";
import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { Account } from "./Account.ts";
import {
  ProblemText,
  reasonOf,
  reasonOfExit,
  Sheet,
  SkyLink,
  SkyAddress,
  SkyWay,
  useCredentials,
} from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { CodeField, ResendCode, useCode, useForgetAnswer, useUnanswered } from "./CodeField.tsx";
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

  // A confirmation without an answer may have spent its code on a confirmed address: signing in
  // with the password it sent tells, and works either way.
  const unanswered = useUnanswered<string | undefined>();
  const offering = Option.isSome(unanswered.sent);

  const reason = Option.orElse(reasonOf(checked), () =>
    Option.orElse(reasonOf(result), () =>
      offering ? Option.some<Account.Reason>("confirm-unanswered") : Option.none(),
    ),
  );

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

    const sent = asksPassword ? password : undefined;
    const exit = await confirm({ email, code: code.value, password: sent });

    if (Exit.isSuccess(exit)) confirmed();
    else if (Option.contains(reasonOfExit(exit), "confirm-unanswered")) unanswered.keep(sent);
  };

  const signIn = async () => {
    if (checking() || Option.isNone(unanswered.sent)) return;

    Keyboard.dismiss();

    const exit = await check({ email, password: unanswered.sent.value });

    if (Exit.isSuccess(exit)) confirmed();
    // Not confirmed yet: the code may still confirm the address.
    else if (Option.contains(reasonOfExit(exit), "not-confirmed")) unanswered.settle();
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
    <Scene
      step="account"
      title="Schau in dein Postfach"
      lead={
        <>
          {/* A known address gets no mail, and the server's answer doesn't say so. */}
          Der Code gilt {Accounts.codeMinutes} Minuten. Kommt keiner an{" "}
          <SkyAddress after="?">{email}</SkyAddress>? Dann gibt es zu dieser Adresse vielleicht
          schon ein Konto. Melde dich damit an.
        </>
      }
      problem={<ProblemText reason={reason} />}
      action={
        offering ? (
          <Button
            large
            block
            label="Mit Passwort anmelden"
            busy={checked.waiting}
            onPress={() => void signIn()}
          />
        ) : (
          <Button
            large
            block
            label="Bestätigen"
            disabled={!complete}
            busy={result.waiting}
            onPress={() => void submit()}
          />
        )
      }
    >
      <SceneBody>
        <Sheet>
          <CodeField value={code.value} onChangeText={code.set} />
          {asksPassword ? (
            <Field
              line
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
              onSubmitEditing={() => void (offering ? signIn() : submit())}
            />
          ) : null}
          {/* A spent code's address gets no new one, so only the sign-in tells, or leaving ends it. */}
          <ResendCode
            result={resent}
            send={() => sendCode(email).then(Exit.isSuccess)}
            onSent={() => {
              code.clear();
              forgetAnswers();
            }}
            hidden={offering}
          />
          <Button
            kind="secondary"
            label="Andere E-Mail-Adresse verwenden"
            block
            onPress={otherAddress}
          />
        </Sheet>
        <SkyWay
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
      </SceneBody>
    </Scene>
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
  const [result, finish] = useAtom(AccountState.finish, { mode: "promiseExit" });
  const offDevice = useAtomValue(publicComputer);
  const attempting = AccountState.useAttempting();

  AccountState.useLaterOnLeave(email);

  return (
    <Scene
      step="account"
      title="Geschafft!"
      problem={<ProblemText reason={reasonOf(result)} />}
      action={
        <Button
          large
          block
          label="Passkey anlegen"
          busy={result.waiting}
          disabled={attempting}
          onPress={() => void finish({ email, withPasskey: true })}
        />
      }
    >
      <SceneBody>
        <KeyRing />
        <Sheet>
          <Text>
            {offDevice
              ? "Mit einem Passkey auf deinem Handy oder einem Sicherheitsschlüssel meldest du dich künftig ohne Passwort an. Dieser Computer speichert ihn nicht."
              : "Mit einem Passkey meldest du dich künftig mit Face ID, deinem Fingerabdruck oder der Geräte-PIN an. Dein Passwort brauchst du dann nur noch auf Geräten ohne diesen Passkey."}
          </Text>
          {/* A public computer starts no notebook key, so there is nothing to secure there yet. */}
          {offDevice ? null : (
            <Text variant="subhead">
              Im nächsten Schritt bekommst du eine Notfallkarte. Sie öffnet dein Notizbuch auch,
              wenn dieses Gerät weg ist.
            </Text>
          )}
        </Sheet>
        <View style={styles.later}>
          <SkyLink
            label="Später"
            disabled={attempting}
            onPress={() => void finish({ email, withPasskey: false })}
          />
        </View>
      </SceneBody>
    </Scene>
  );
}

const styles = StyleSheet.create({
  later: { alignItems: "center" },
});
