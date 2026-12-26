import { Button } from "@stu/ui/Button";
import { Text } from "@stu/ui/Text";
import { useRouter } from "expo-router";

import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { SceneArt } from "../../ui/SceneArt.ts";
import { AccountState } from "./AccountState.ts";
import { Sheet } from "./AccountForm.tsx";

/**
 * An address the app doesn't know, from a typo, an old link or a wrong deep link. The way back
 * goes to `/`, which is the Übersicht when signed in and the access code when not, and takes the
 * wrong address off the stack.
 */
export function NotFoundScreen() {
  const router = useRouter();
  const access = AccountState.useAccess();

  if (access === "loading") return null;

  return (
    <Scene
      named
      step="signIn"
      title="Seite nicht gefunden"
      action={
        <Button
          large
          block
          label={access === "signed-out" ? "Zur Startseite" : "Zur Übersicht"}
          onPress={() => router.dismissTo("/")}
        />
      }
    >
      <SceneBody art={SceneArt.plane}>
        <Sheet>
          <Text>
            Diese Adresse gibt es in Studienbuch nicht. Vielleicht hat sich ein Tippfehler
            eingeschlichen, oder der Link ist veraltet.
          </Text>
        </Sheet>
      </SceneBody>
    </Scene>
  );
}
