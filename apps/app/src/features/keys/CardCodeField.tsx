import { Field, type FieldProps } from "@stu/ui/Field";
import { Theme } from "@stu/ui/Theme";
import { StyleSheet } from "react-native";

import { ShownSecret } from "../../infra/device/ShownSecret.ts";
import { FetchFromPasswordManager } from "./PasswordManagerButtons.tsx";

/**
 * Where the student types a Notfallkarte's code: 28 characters in a type small enough to show
 * whole at 390 px. Case, spaces and dashes don't matter (`RecoveryCode.parse`). Below it,
 * "Aus dem Passwortmanager holen" fills it, and waits with it while its code is checked (`readOnly`).
 */
export function CardCodeField(
  props: Omit<FieldProps, "label" | "placeholder" | "inputStyle"> & {
    readonly label?: string;
    readonly onChangeText: (text: string) => void;
    readonly readOnly: boolean;
  },
) {
  ShownSecret.useShownSecret();

  return (
    <>
      <Field
        label="Code von deiner Notfallkarte"
        placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
        autoCapitalize="characters"
        autoCorrect={false}
        autoComplete="off"
        spellCheck={false}
        returnKeyType="go"
        {...props}
        inputStyle={styles.typed}
      />
      <FetchFromPasswordManager onCard={props.onChangeText} disabled={props.readOnly} />
    </>
  );
}

const styles = StyleSheet.create({
  typed: { fontFamily: Theme.codeFontFamily, fontSize: 15, letterSpacing: 0 },
});
