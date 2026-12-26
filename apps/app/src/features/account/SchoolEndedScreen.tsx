import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { GateShell } from "../../ui/AuthShell.tsx";
import { EntriesState } from "../export/EntriesState.ts";
import { LackingPhotos } from "../export/LackingPhotos.tsx";
import { ProblemBox } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { Deletion } from "./Deletion.ts";

/**
 * The last step of an account that went with its school (`AccountState.heldAtSchoolEnd`): the
 * entries this device still holds, as a PDF, and "Weiter", which wipes them. The PDF needs neither
 * the server nor the notebook's key, because the device holds the rows opened.
 */
export function SchoolEndedScreen({ accountId }: { readonly accountId: string }) {
  const { color } = Theme.useTheme();
  const router = useRouter();
  const focus = useFocusOnMount();
  const press = EntriesState.usePress(accountId);
  // The file with its photos takes a moment, and "Weiter" would delete them under it.
  const saving = useAtomValue(EntriesState.save(accountId)).waiting;
  const [leaving, leave] = useAtom(AccountState.leaveSchool);
  const problem = useAtomValue(AccountState.deletionProblem);

  return (
    <GateShell>
      <View style={styles.card}>
        {/* The step takes the focus, so a screen reader announces it. */}
        <View ref={focus} accessible accessibilityRole="header" aria-level={1} tabIndex={-1}>
          <Heading variant="title2" weight="bold">
            Studienbuch ist an deiner Schule beendet.
          </Heading>
        </View>
        <Text variant="body" style={{ color: color.inkSoft }}>
          Dein Konto wurde gelöscht. Sichere jetzt deine Einträge. Mit „Weiter“ werden sie von
          diesem Gerät gelöscht.
        </Text>
        {Option.match(problem, {
          onNone: () => null,
          onSome: (reason) => <ProblemBox>{Deletion.sentence[reason]}</ProblemBox>,
        })}
        <View style={styles.buttons}>
          <Button
            kind="action"
            icon="document"
            label="Einträge sichern"
            block
            busy={press._tag === "Loading"}
            onPress={() => {
              if (press._tag !== "Loading") press.run();
            }}
          />
          {press._tag === "Reload" ? (
            <Text variant="footnote" style={{ color: color.inkSoft }}>
              {EntriesState.reloads}
            </Text>
          ) : null}
          <LackingPhotos accountId={accountId} last />
          <Button
            kind="secondary"
            label="Weiter"
            block
            busy={leaving.waiting}
            onPress={() => {
              if (saving) return;

              // As this step took the routes away, the router left the browser an address none of them
              // has. A tab reloaded since would go on to "Seite nicht gefunden".
              router.replace("/");
              leave(accountId);
            }}
          />
        </View>
      </View>
    </GateShell>
  );
}

const styles = StyleSheet.create({
  card: { gap: Tokens.space.md },
  buttons: { gap: Tokens.space.sm, marginTop: Tokens.space.sm },
});
