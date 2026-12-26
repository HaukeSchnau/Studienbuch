import { useAtom, useAtomValue } from "@effect/atom-react";
import { Demo } from "@stu/api/Demo";
import { System } from "@stu/api/System";
import { Button } from "@stu/ui/Button";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { StyleSheet } from "react-native";

import { ServerInfo } from "../diagnostics/ServerInfo.ts";
import { PublicComputerChoice } from "../keys/PublicComputerChoice.tsx";
import { ProblemText, reasonOf } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";

/**
 * "Anmelden als Lena", "… als Tom" and "… als Mia": a test shortcut into the demo school's students,
 * without a password. One web build serves every server, so it shows only once this server says it
 * is a development or preview server (`System.info`), and the server checks again on sign-in.
 * `withChoice` brings "Öffentlicher Computer" to a screen that has no choice of its own.
 */
export function PersonaShortcuts({ withChoice = false }: { readonly withChoice?: boolean }) {
  const info = useAtomValue(ServerInfo.info);

  if (!AsyncResult.isSuccess(info) || !System.isDevelopmentOrPreview(info.value.environment)) {
    return null;
  }

  return (
    <Paper style={styles.box}>
      <Shortcuts withChoice={withChoice} />
    </Paper>
  );
}

/** On the paper, whose light colours only what lies on it gets. */
function Shortcuts({ withChoice }: { readonly withChoice: boolean }) {
  const { color } = Theme.useTheme();

  return (
    <>
      <Text
        variant="footnote"
        style={[styles.tag, { backgroundColor: color.warningTint, color: color.warning }]}
      >
        Nur zum Testen
      </Text>
      {withChoice ? <PublicComputerChoice onWhite /> : null}
      {Demo.Persona.literals.map((persona) => (
        <PersonaButton key={persona} persona={persona} />
      ))}
      <Text variant="footnote" weight="regular" style={{ color: color.inkSoft }}>
        Ohne Passwort, mit den Daten der Demo-Schule. Das gibt es nur auf Entwicklungs- und
        Vorschauservern.
      </Text>
    </>
  );
}

function PersonaButton({ persona }: { readonly persona: Demo.Persona }) {
  const [result, signIn] = useAtom(AccountState.signInAs(persona), { mode: "promiseExit" });
  const attempting = AccountState.useAttempting();
  const signingIn = AccountState.useSigningIn(result);

  return (
    <>
      <Button
        kind="secondary"
        small
        block
        label={signingIn ? "Anmeldung läuft …" : `Anmelden als ${Demo.names[persona]}`}
        busy={signingIn}
        disabled={attempting}
        onPress={() => void signIn()}
      />
      <ProblemText reason={reasonOf(result)} />
    </>
  );
}

const styles = StyleSheet.create({
  box: {
    // Out of sight until the content scrolls.
    marginTop: Tokens.space.xxxl,
    marginBottom: Tokens.space.xl,
    gap: Tokens.space.md,
  },
  tag: {
    alignSelf: "flex-start",
    paddingHorizontal: Tokens.space.sm,
    paddingVertical: Tokens.space.xxs,
    borderRadius: Tokens.radius.pill,
    overflow: "hidden",
  },
});
