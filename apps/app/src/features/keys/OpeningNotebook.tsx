import { useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { Scene, SceneBody, SceneWait } from "../../ui/Scene.tsx";
import { Walk } from "../../ui/Walk.ts";
import { Sheet, SkyLink } from "../account/AccountForm.tsx";
import { KeysState } from "./KeysState.ts";
import { LockedNotebook } from "./LockedNotebook.tsx";
import { NotebookKeys } from "./NotebookKeys.ts";
import { useOpensLater } from "./useOpensLater.ts";

/**
 * Whether the way in still waits for the notebook's key. Once a try ended without an answer, the app
 * itself could show too, so the student may go there.
 */
export const useOpening = (accountId: string) => {
  const status = useAtomValue(KeysState.status(accountId));
  const underway = Walk.useUnderway();

  return (
    Option.isNone(NotebookKeys.unlocked(status)) ||
    (underway && Option.isSome(NotebookKeys.unopened(status)))
  );
};

/**
 * The wait for the notebook's key after signing in: the way itself, and once it takes long the
 * notebook, still locked, with what goes on. At the app's own start nothing, as in `SceneWait`, where
 * the notice above the tabs says it (`AccountNotice`).
 */
export function OpeningNotebook({ accountId }: { readonly accountId: string }) {
  const underway = Walk.useUnderway();
  const later = useOpensLater(accountId);
  const tried = Option.isSome(NotebookKeys.unopened(useAtomValue(KeysState.status(accountId))));
  const arrive = Walk.useArrive();

  if (!underway || Option.isNone(later)) return <SceneWait />;

  const { text, opening, retry } = later.value;

  return (
    <Scene
      title="Noch verschlossen"
      action={
        tried ? (
          <Button large block label="Noch einmal versuchen" busy={opening} onPress={retry} />
        ) : undefined
      }
    >
      <SceneBody>
        <LockedNotebook />
        <Alert announcement={text}>
          <Sheet>
            <Text>{text}</Text>
          </Sheet>
        </Alert>
        {tried ? (
          <View style={styles.centred}>
            <SkyLink label="Zur Übersicht" onPress={arrive} />
          </View>
        ) : null}
      </SceneBody>
    </Scene>
  );
}

const styles = StyleSheet.create({ centred: { alignItems: "center" } });
