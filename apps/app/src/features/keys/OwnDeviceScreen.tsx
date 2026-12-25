import { OnPaper } from "@stu/ui/OnPaper";
import { Text } from "@stu/ui/Text";
import { StyleSheet } from "react-native";

import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { Sheet } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";

/** Where a notebook that can't start here starts (`NotebookKeys.Status.NotHere`). */
export const ownDevice =
  "Dein Notizbuch richtest du auf deinem eigenen Handy oder Computer ein. Melde dich dort genauso an wie hier. Danach öffnest du es auch hier, mit Passkey oder Notfallkarte.";

/**
 * In place of the tabs where the notebook can't start: an account without a key or card here, as
 * an email account right after its sign-up on a public computer.
 */
export function OwnDeviceScreen() {
  return (
    <Scene step="locked" title="Weiter auf deinem Gerät">
      <SceneBody>
        <Sheet>
          <Text>{ownDevice}</Text>
        </Sheet>
        <OnPaper style={styles.signOut}>
          <SignOutButton />
        </OnPaper>
      </SceneBody>
    </Scene>
  );
}

const styles = StyleSheet.create({ signOut: { alignItems: "center" } });
