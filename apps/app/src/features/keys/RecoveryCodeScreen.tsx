import { useAtom } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import type * as Atom from "effect/reactivity/Atom";
import { Redirect, Stack, useRouter } from "expo-router";
import { useState } from "react";
import { Keyboard } from "react-native";

import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { SkyWay } from "../account/AccountForm.tsx";
import { useForgetAnswer } from "../account/CodeField.tsx";
import { KeyProblemBox, keyReasonOf } from "./KeysUi.tsx";
import { KeysState } from "./KeysState.ts";
import { FetchFromPasswordManager } from "./PasswordManagerButtons.tsx";
import { TypedCard } from "./RecoveryCard.tsx";

/** "Notfallkarte": the code typed in, which opens the notebook on this device. */
export function RecoveryCodeScreen() {
  const account = KeysState.useAccountId();

  return Option.match(account, {
    onNone: () => <Redirect href="/anmelden" />,
    onSome: (accountId) => <EnterCode accountId={accountId} />,
  });
}

/**
 * The code as typed so far, which lives in this screen's memory only. An edit forgets the last
 * answer of the form's `action`, so a refusal never stands under a code it wasn't about. The field
 * is read-only while `action` runs, or its late answer would land under the edited code.
 */
export function useTypedCode(
  action: Atom.Writable<AsyncResult.AsyncResult<unknown, unknown>, Atom.Reset>,
) {
  const [code, setCode] = useState("");
  const forgetAnswer = useForgetAnswer(action);

  const edit = (text: string) => {
    if (text !== code) forgetAnswer();
    setCode(text);
  };

  return [code, edit] as const;
}

function EnterCode({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const [code, setCode] = useTypedCode(KeysState.unlockWithCode(accountId));
  const [opened, open] = useAtom(KeysState.unlockWithCode(accountId), { mode: "promiseExit" });
  const opening = useRunning(KeysState.unlockWithCode(accountId));
  const reason = keyReasonOf(opened);

  const submit = async () => {
    if (opening()) return;

    Keyboard.dismiss();

    if (Exit.isSuccess(await open(code))) router.dismissTo("/");
  };

  return (
    <Scene
      inMain
      step="locked"
      title="Tipp den Code ein"
      lead="Er steht auf deiner Notfallkarte."
      problem={<KeyProblemBox reason={reason} />}
      action={
        <Button
          large
          block
          label="Öffnen"
          busy={opened.waiting}
          disabled={code.trim() === ""}
          onPress={() => void submit()}
        />
      }
    >
      {/* The scene brings its own way back. */}
      <Stack.Screen options={{ headerShown: false }} />
      <SceneBody>
        <TypedCard
          value={code}
          onChangeText={setCode}
          onSubmitEditing={() => void submit()}
          readOnly={opened.waiting}
          invalid={Option.isSome(reason)}
        />
        <FetchFromPasswordManager onSky onCard={setCode} disabled={opened.waiting} />
        <SkyWay label="Zurück" href="/notizbuch-entsperren" back />
      </SceneBody>
    </Scene>
  );
}
