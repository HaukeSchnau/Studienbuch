import { useAtom, useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Arrive } from "@stu/ui/Arrive";
import { Button } from "@stu/ui/Button";
import { Note } from "@stu/ui/Note";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useShown } from "../../ui/useShown.ts";
import { Entries } from "./Entries.ts";
import { EntriesState } from "./EntriesState.ts";

/**
 * What the last press on "Einträge sichern" left to say, under the button: that no file came, with a
 * way on without the photos, and which photos the last file lacks. Many open that file only once the
 * account is gone, and the photo with it. `last` is the last step at a school's end, where no other
 * try helps.
 */
export function EntriesNotes({
  accountId,
  last = false,
}: {
  readonly accountId: string;
  readonly last?: boolean;
}) {
  const [saving, save] = useAtom(EntriesState.save(accountId));
  const failed = AsyncResult.isFailure(saving) && !saving.waiting;
  // The button may stand at the screen's foot, and the note below it.
  const shown = useShown(failed, arrives);

  const lacking = AsyncResult.value(useAtomValue(EntriesState.lacking(accountId))).pipe(
    Option.filter(({ missing }) => missing > 0),
  );

  if (saving.waiting || (!failed && Option.isNone(lacking))) return null;

  const withPhotos = Option.exists(
    AsyncResult.error(saving),
    (error) => error._tag === "EntriesState.NotSaved" && error.photos,
  );

  return (
    <View ref={shown} style={styles.notes}>
      {failed ? (
        <Said text={Entries.notSaved(last)}>
          {withPhotos ? (
            <View style={styles.way}>
              <Button
                small
                kind="note"
                label="Ohne Fotos sichern"
                onPress={() => save("without-photos")}
              />
            </View>
          ) : null}
        </Said>
      ) : null}
      {Option.match(lacking, {
        onNone: () => null,
        onSome: ({ missing, again }) => <Said text={Entries.lacking(missing, again && !last)} />,
      })}
    </View>
  );
}

/** How long a note takes to come in. */
const arrives = 320;

function Said({ text, children }: { readonly text: string; readonly children?: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <Arrive from="above" duration={arrives}>
      <Note style={styles.note}>
        <Alert announcement={text}>
          <Text variant="subhead" weight="bold" style={{ color: color.noteInk }}>
            {text}
          </Text>
        </Alert>
        {children}
      </Note>
    </Arrive>
  );
}

const styles = StyleSheet.create({
  notes: { gap: Tokens.space.sm },
  note: { gap: Tokens.space.sm },
  way: { alignItems: "flex-start" },
});
