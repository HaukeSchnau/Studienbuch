import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Access } from "@stu/api/Access";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Paper } from "@stu/ui/Paper";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, type TextInputSelectionChangeEvent } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { Stamp } from "../../ui/Stamp.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { AccessCode } from "./AccessCode.ts";
import { ProblemBox, SkyWay } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { PersonaShortcuts } from "./PersonaShortcuts.tsx";
import { useForgetAnswer } from "./CodeField.tsx";
import { Steps } from "./Steps.ts";
import { TypedCode } from "./TypedCode.ts";

/**
 * What the start says after this device wiped the account it held (`AccountState.Wipe`). The
 * server says `accountDeleted` for every deletion, so the sentence names who deleted the account
 * only for a removed device, and at the school's end says only that both happened.
 */
const wipedSentence: Record<AccountState.Wipe, string> = {
  deviceRemoved:
    "Dieses Gerät wurde aus deinem Konto entfernt, und was dein Konto hier gespeichert hatte, ist gelöscht. War das ein Versehen, melde dich wieder an und öffne dein Notizbuch mit deinem Passkey oder deiner Notfallkarte.",
  removedWithUnsent:
    "Dieses Gerät wurde aus deinem Konto entfernt, und was dein Konto hier gespeichert hatte, ist gelöscht. Was es noch nicht übertragen hatte, ist verloren. War das ein Versehen, melde dich wieder an und öffne dein Notizbuch mit deinem Passkey oder deiner Notfallkarte.",
  accountDeleted:
    "Dein Konto wurde gelöscht. Was es auf diesem Gerät gespeichert hatte, ist ebenfalls gelöscht.",
  schoolEnded:
    "Studienbuch ist an deiner Schule beendet, und dein Konto wurde gelöscht. Was es auf diesem Gerät gespeichert hatte, ist ebenfalls gelöscht.",
};

/**
 * "Moin!": the access code on the slip of paper from the school. A whole code earns a stamp before the
 * server is asked, and one the server takes a second, with its school's name, before "Dein Schlüssel".
 * Changing the code clears the last refusal, and the way back finds the code again.
 */
export function WelcomeScreen() {
  const router = useRouter();
  const [result, redeem] = useAtom(AccessCode.redeem, { mode: "promiseExit" });
  const forgetResult = useForgetAnswer(AccessCode.redeem);
  const redeeming = useRunning(AccessCode.redeem);
  const keep = useAtomSet(Steps.reservation);
  const keepCode = useAtomSet(Steps.accessCode);
  const resetCardSignUp = useAtomSet(AccountState.signUpWithCard);
  const resetPasskeySignUp = useAtomSet(AccountState.signUpWithPasskey);
  const typed = Option.getOrElse(useAtomValue(Steps.accessCode), () => "");
  const code = useAccessCode(typed, forgetResult);
  const complete = Access.isCode(code.value);
  const reason = reasonOf(result);
  const wiped = useAtomValue(AccountState.wiped);
  const haptic = useHaptics();
  const [redeemed, setRedeemed] = useRedeemed(() => router.push("/konto-anlegen"));

  const found = Option.filter(useAtomValue(Steps.reservation), () => redeemed);

  const submit = async () => {
    if (!complete || redeeming() || redeemed) return;

    Keyboard.dismiss();
    const exit = await redeem({ payload: { code: code.value } });

    if (Exit.isSuccess(exit)) {
      keep(Option.some(exit.value));
      keepCode(Option.some(code.value));
      // A new code starts its sign-up afresh, without the last one's answer.
      resetCardSignUp(Atom.Reset);
      resetPasskeySignUp(Atom.Reset);
      haptic("success");
      setRedeemed(true);
    }
  };

  return (
    <Scene
      named
      step="code"
      title="Moin!"
      lead="Welcher Code steht auf dem Zettel deiner Schule?"
      extra={<PersonaShortcuts withChoice />}
      problem={Option.match(reason, {
        onNone: () => null,
        onSome: (each) => <ProblemBox>{AccessCode.sentence[each]}</ProblemBox>,
      })}
      action={
        <Button
          large
          block
          label={result.waiting || redeemed ? "Wird geprüft …" : "Weiter"}
          disabled={!complete}
          busy={result.waiting || redeemed}
          onPress={() => void submit()}
        />
      }
    >
      <SceneBody>
        {Option.match(wiped, {
          onNone: () => null,
          onSome: (why) => <ProblemBox>{wipedSentence[why]}</ProblemBox>,
        })}
        <Paper tilt={-1} style={styles.slip}>
          <Field
            line
            label="Zugangscode"
            // Its school takes the hint's place, so nothing below moves as the code is found.
            hint={Option.match(found, {
              onNone: () =>
                "Groß- und Kleinschreibung sind egal, die Bindestriche setzen wir selbst.",
              onSome: AccessCode.describe,
            })}
            value={code.value}
            onChangeText={code.set}
            selection={code.selection}
            onSelectionChange={code.onSelectionChange}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect={false}
            spellCheck={false}
            returnKeyType="go"
            onSubmitEditing={() => void submit()}
            invalid={Option.isSome(reason)}
            // The step goes on with the code it asked about.
            readOnly={result.waiting || redeemed}
            inputStyle={styles.code}
          />
          {/* The first stamp says the code is whole, the second that the school knows it. */}
          <Stamp>
            {redeemed ? "gefunden" : complete && Option.isNone(reason) ? "vollständig" : undefined}
          </Stamp>
        </Paper>
        <SkyWay question="Schon ein Konto?" label="Anmelden" href="/anmelden" />
      </SceneBody>
    </Scene>
  );
}

/** Long enough to read the school's name under the second stamp, in ms. */
const readsSchool = 700;

/** Whether the server took the code. The step then shows its school for a moment and goes on by itself. */
export function useRedeemed(goOn: () => void) {
  const [redeemed, setRedeemed] = useState(false);
  const next = useStableCallback(goOn);

  useEffect(() => {
    if (!redeemed) return;

    const timer = setTimeout(() => {
      next();
      // The way back finds the step ready for another code.
      setRedeemed(false);
    }, readsSchool);

    return () => clearTimeout(timer);
  }, [redeemed, next]);

  return [redeemed, setRedeemed] as const;
}

/**
 * The code as printed on the school's paper, from `initial`: repaired as it is typed, hyphens set
 * in, and the caret behind what was typed (`TypedCode.access`). Rewriting the text would move the
 * caret to the end, so `selection` sets it once after each edit and lets go at the next move.
 * `onEdit` runs when the code changes, so an answer about the old code goes.
 */
export function useAccessCode(initial: string, onEdit: () => void) {
  const [value, setValue] = useState(initial);
  const [selection, setSelection] = useState<TypedCode.Selection | undefined>(undefined);
  const before = useRef<TypedCode.Selection>({ start: initial.length, end: initial.length });

  return {
    value,
    selection,
    onSelectionChange: (event: TextInputSelectionChangeEvent) => {
      before.current = event.nativeEvent.selection;
      setSelection(undefined);
    },
    set: (text: string) => {
      const next = TypedCode.access(value, text, before.current);

      if (next.value !== value) onEdit();
      before.current = { start: next.caret, end: next.caret };
      setValue(next.value);
      setSelection(before.current);
    },
  };
}

const reasonOf = (result: AsyncResult.AsyncResult<unknown, { readonly _tag: string }>) =>
  Option.map(AsyncResult.error(result), AccessCode.reasonOf);

const styles = StyleSheet.create({
  slip: { gap: Tokens.space.sm },
  // A whole code fits beside the slip's margins at 320 points, in the iPhone's wider Menlo too.
  code: { fontSize: 20, letterSpacing: 0, fontFamily: Theme.codeFontFamily },
});
