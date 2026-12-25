import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Paper } from "@stu/ui/Paper";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { type ReactNode, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { KeyRing } from "../../ui/KeyRing.tsx";
import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { StickerChoice } from "../../ui/StickerChoice.tsx";
import { WayArt } from "../../ui/WayArt.ts";
import { KeyProblemBox, keyReasonOf } from "../keys/KeysUi.tsx";
import { FetchFromPasswordManager } from "../keys/PasswordManagerButtons.tsx";
import { PublicComputerChoice } from "../keys/PublicComputerChoice.tsx";
import { TypedCard } from "../keys/RecoveryCard.tsx";
import { useTypedCode } from "../keys/RecoveryCodeScreen.tsx";
import { Account } from "./Account.ts";
import { ProblemText, reasonOf, SkyLink, SkyWay, useCredentials } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { PersonaShortcuts } from "./PersonaShortcuts.tsx";
import { Steps } from "./Steps.ts";

const ways = [
  { value: "passkey", label: "Passkey", art: WayArt.key },
  { value: "email", label: "E-Mail", art: WayArt.mail },
  { value: "card", label: "Notfallkarte", art: WayArt.card },
] as const satisfies ReadonlyArray<{ readonly value: Steps.WayIn; readonly [key: string]: string }>;

/** One way in: what shows under the choice, and its button on the ground. */
interface Shown {
  readonly body: ReactNode;
  readonly problem: ReactNode;
  readonly action: ReactNode;
}

/**
 * "Willkommen zurück!": the student picks what they have, a passkey, the email address or the
 * Notfallkarte, and one of them shows at a time. It opens with the one used last while the app runs,
 * else with the passkey, or with the email address where the device has no passkeys. A device whose
 * session ended goes back to its tabs from here, and a code can't add another account to it.
 */
export function SignInScreen({ start }: { readonly start?: Steps.WayIn }) {
  const access = AccountState.useAccess();
  const attempting = AccountState.useAttempting();
  const haptic = useHaptics();
  const [picked, pick] = useWayIn(start);
  const here = useAtomValue(AccountState.passkeysHere);

  const shown: Record<Steps.WayIn, Shown> = {
    passkey: usePasskeyWay(),
    email: useEmailWay(),
    card: useCardWay(),
  };

  // A device that can't say counts as one without passkeys, as when a sign-up starts.
  const way = Option.getOrElse(picked, () =>
    AsyncResult.getOrElse(here, () => false) ? "passkey" : "email",
  );

  const waiting = Option.isNone(picked) && AsyncResult.isInitial(here);

  return (
    <Scene
      named
      step="signIn"
      title="Willkommen zurück!"
      lead="Womit kommst du herein?"
      problem={waiting ? null : shown[way].problem}
      action={waiting ? null : shown[way].action}
      extra={<PersonaShortcuts />}
    >
      {/* Shown once the device answered, all at once, so nothing on it moves when it does. */}
      {waiting ? null : (
        <SceneBody>
          <StickerChoice
            label="Womit kommst du herein?"
            options={ways}
            value={way}
            disabled={attempting}
            onChange={(next) => {
              if (next === way) return;

              haptic("tick");
              pick(next);
            }}
          />
          {shown[way].body}
          <PublicComputerChoice />
          {access === "ended" ? (
            <SkyWay label="Zurück zur Übersicht" href="/" back />
          ) : (
            <SkyWay question="Noch kein Konto?" label="Code eingeben" href="/aktivieren" />
          )}
        </SceneBody>
      )}
    </Scene>
  );
}

/**
 * The way in picked last while the app runs. A link straight to one, `start`, opens with that until the
 * student picks another.
 */
export function useWayIn(start: Steps.WayIn | undefined) {
  const [last, keep] = useAtom(Steps.wayIn);
  const [linked, setLinked] = useState(start);

  const pick = (way: Steps.WayIn) => {
    setLinked(undefined);
    keep(Option.some(way));
  };

  return [Option.orElse(Option.fromNullishOr(linked), () => last), pick] as const;
}

function usePasskeyWay(): Shown {
  const [result, signIn] = useAtom(AccountState.signInWithPasskey, { mode: "promiseExit" });
  const attempting = AccountState.useAttempting();
  const signingIn = AccountState.useSigningIn(result);

  return {
    body: <KeyRing />,
    problem: (
      <ProblemText reason={Option.map(reasonOf(result), Account.withoutPasskey("sign-in"))} />
    ),
    action: (
      <Button
        large
        block
        label="Mit Passkey anmelden"
        busy={signingIn}
        disabled={attempting}
        onPress={() => void signIn()}
      />
    ),
  };
}

function useEmailWay(): Shown {
  const router = useRouter();
  const { email, setEmail, password, setPassword, passwordField, toPassword } = useCredentials();
  const keepTyped = useAtomSet(Steps.forgotten);
  const keepSentTo = useAtomSet(Steps.resetSentTo);
  const [result, signIn] = useAtom(AccountState.signIn, { mode: "promiseExit" });
  const attempting = AccountState.useAttempting();
  const signingIn = AccountState.useSigningIn(result);

  // "Passwort vergessen?" starts with the address typed here, from its first step.
  const forgot = () => {
    keepTyped(Option.some(email.trim()));
    keepSentTo(Option.none());
    router.push("/passwort-vergessen");
  };

  // An empty field would only go to the server and back.
  const complete = email.trim() !== "" && password !== "";

  const submit = async () => {
    if (!complete || attempting) return;

    Keyboard.dismiss();
    await signIn({ email, password });
  };

  return {
    body: (
      <>
        <Paper tilt={-1} style={styles.form}>
          <Field
            line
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
            line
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
            onSubmitEditing={() => void submit()}
          />
        </Paper>
        <View style={styles.centred}>
          <SkyLink label="Passwort vergessen?" onPress={forgot} />
        </View>
      </>
    ),
    problem: <ProblemText reason={reasonOf(result)} />,
    action: (
      <Button
        large
        block
        label={signingIn ? "Anmeldung läuft …" : "Anmelden"}
        disabled={!complete || attempting}
        busy={signingIn}
        onPress={() => void submit()}
      />
    ),
  };
}

/** The card's 28 characters sign in to an account that signed up without an address and open its notebook in one go. */
function useCardWay(): Shown {
  const [code, setCode] = useTypedCode(AccountState.signInWithCard);
  const [result, signIn] = useAtom(AccountState.signInWithCard, { mode: "promiseExit" });
  const keyReason = keyReasonOf(result);
  const reason = reasonOf(result);
  const attempting = AccountState.useAttempting();
  const signingIn = AccountState.useSigningIn(result);

  const submit = () => {
    if (code.trim() === "" || attempting) return;

    Keyboard.dismiss();
    void signIn(code);
  };

  return {
    body: (
      <>
        <TypedCard
          lead="Tipp den Code von deiner Karte ein. Gehört zu deinem Konto eine E-Mail-Adresse, melde dich besser mit der Adresse an und öffne dein Notizbuch danach mit der Karte."
          value={code}
          onChangeText={setCode}
          onSubmitEditing={submit}
          readOnly={attempting}
          invalid={Option.isSome(keyReason) || Option.isSome(reason)}
        />
        <FetchFromPasswordManager onSky onCard={setCode} disabled={attempting} />
      </>
    ),
    problem: (
      <>
        <KeyProblemBox reason={keyReason} />
        <ProblemText reason={reason} />
      </>
    ),
    action: (
      <Button
        large
        block
        label={signingIn ? "Anmeldung läuft …" : "Anmelden"}
        disabled={code.trim() === "" || attempting}
        busy={signingIn}
        onPress={submit}
      />
    ),
  };
}

const styles = StyleSheet.create({
  form: { gap: Tokens.space.md },
  centred: { alignItems: "center" },
});
