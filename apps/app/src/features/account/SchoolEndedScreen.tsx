import { useAtom, useAtomValue } from "@effect/atom-react";
import { Button } from "@stu/ui/Button";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useRouter } from "expo-router";
import { StyleSheet, View } from "react-native";

import { GateShell } from "../../ui/AuthShell.tsx";
import { useConfirm } from "../../ui/useConfirm.tsx";
import { EntriesNotes } from "../export/EntriesNotes.tsx";
import { EntriesState } from "../export/EntriesState.ts";
import { ProblemBox } from "./AccountForm.tsx";
import { AccountState } from "./AccountState.ts";
import { Deletion } from "./Deletion.ts";

const didNotWork = "Das Sichern hat gerade nicht geklappt.";
const mayNotHaveWorked = "Dieses Gerät weiß nicht, ob das Sichern geklappt hat.";

const gone =
  "Wenn du sie jetzt löschst, sind sie auf diesem Gerät weg, und wir können sie nicht zurückholen.";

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
  const [saving, save] = useAtom(EntriesState.save(accountId));
  const failed = useAtomValue(EntriesState.failed(accountId));
  const confirm = useConfirm();
  const [leaving, leave] = useAtom(AccountState.leaveSchool);
  const problem = useAtomValue(AccountState.deletionProblem);

  const next = async () => {
    const last = failed.pipe(AsyncResult.value, Option.flatten);

    // A device that can't read its note can't tell, and this can't be taken back.
    if (AsyncResult.isFailure(failed) || Option.isSome(last)) {
      const known = Option.exists(last, (each) => each.known);

      const answer = await confirm.ask({
        title: "Einträge löschen?",
        paragraphs: [`${known ? didNotWork : mayNotHaveWorked} ${gone}`],
        instead: "Noch einmal sichern",
        proceed: "Löschen",
      });

      // It waits by itself for what the button waits for, as right after a restart.
      if (answer === "instead") save("with-photos");

      if (answer !== "proceed") return;
    }

    // As this step took the routes away, the router left the browser an address none of them
    // has. A tab reloaded since would go on to "Seite nicht gefunden".
    router.replace("/");
    leave(accountId);
  };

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
            busy={press._tag === "Loading" || leaving.waiting}
            onPress={() => {
              if (press._tag !== "Loading") press.run();
            }}
          />
          {press._tag === "Reload" ? (
            <Text variant="footnote" style={{ color: color.inkSoft }}>
              {EntriesState.reloads}
            </Text>
          ) : null}
          <EntriesNotes accountId={accountId} last tooLate={leaving.waiting} />
          <Button
            kind="secondary"
            label="Weiter"
            block
            // The file with its photos takes a moment, and this would delete them under it.
            busy={leaving.waiting || saving.waiting || AsyncResult.isInitial(failed)}
            onPress={() => void next()}
          />
        </View>
      </View>
      {confirm.dialog}
    </GateShell>
  );
}

const styles = StyleSheet.create({
  card: { gap: Tokens.space.md },
  buttons: { gap: Tokens.space.sm, marginTop: Tokens.space.sm },
});
