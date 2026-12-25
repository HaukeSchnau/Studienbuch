import { AuthHeading } from "@stu/ui/AuthHeading";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { Lead } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";

/** Where a notebook that can't start here starts (`NotebookKeys.Status.NotHere`). */
export const ownDevice =
  "Dein Notizbuch richtest du auf deinem eigenen Handy oder Computer ein. Melde dich dort mit deiner E-Mail-Adresse und deinem Passwort an. Danach öffnest du es auch hier, mit Passkey oder Notfallkarte.";

/**
 * In place of the tabs where the notebook can't start: an account without a key or card here, as
 * an email account right after its sign-up on a public computer.
 */
export function OwnDeviceScreen() {
  return (
    <AuthShell overTabs>
      <AuthHeading>Weiter auf deinem Gerät</AuthHeading>
      <Lead>{ownDevice}</Lead>
      <View style={styles.signOut}>
        <SignOutButton />
      </View>
    </AuthShell>
  );
}

const styles = StyleSheet.create({
  signOut: { alignItems: "center", marginTop: Tokens.space.lg },
});
