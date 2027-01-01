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

const gone =
  "Wenn du sie jetzt löschst, sind sie auf diesem Gerät weg, und wir können sie nicht zurückholen.";

/** What the question says, by why it comes. Words approved by the legal thread on 26.12.2026. */
const question: Record<EntriesState.Unsaved, string> = {
  refused: `Das Sichern hat gerade nicht geklappt. ${gone}`,
  begun: `Dieses Gerät weiß nicht, ob das Sichern geklappt hat. ${gone}`,
  never:
    "Sichere sie vorher, wenn du noch keine PDF hast, in der alles steht. Wenn du deine Einträge jetzt löschst, sind sie auf diesem Gerät weg, und wir können sie nicht zurückholen.",
};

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
  const unsaved = useAtomValue(EntriesState.unsaved(accountId));
  const confirm = useConfirm();
  const [leaving, leave] = useAtom(AccountState.leaveSchool);
  const problem = useAtomValue(AccountState.deletionProblem);

  const next = async () => {
    const lost = Option.flatten(AsyncResult.value(unsaved));

    if (Option.isSome(lost)) {
      const answer = await confirm.ask({
        title: "Einträge löschen?",
        paragraphs: [question[lost.value]],
        instead: lost.value === "never" ? "Jetzt sichern" : "Noch einmal sichern",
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
          <EntriesNotes accountId={accountId} last disabled={leaving.waiting} />
          <Button
            kind="secondary"
            label="Weiter"
            block
            // The file with its photos takes a moment, and this would delete them under it.
            busy={leaving.waiting || saving.waiting || AsyncResult.isInitial(unsaved)}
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
