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
  disabled = false,
}: {
  readonly accountId: string;
  readonly last?: boolean;
  /** No file can be made now, as while the entries are being deleted. */
  readonly disabled?: boolean;
}) {
  const [saving, save] = useAtom(EntriesState.save(accountId));
  const failed = Option.flatten(AsyncResult.value(useAtomValue(EntriesState.failed(accountId))));
  // The button may stand at the screen's foot, and the note below it.
  const shown = useShown(Option.isSome(failed), arrives);

  const lacking = useLacking(accountId);

  if (saving.waiting || (Option.isNone(failed) && Option.isNone(lacking))) return null;

  return (
    <View ref={shown} style={styles.notes}>
      {Option.isSome(failed) ? (
        <Said text={Entries.notSaved(failed.value.known, last)}>
          {failed.value.photos ? (
            <View style={styles.way}>
              <Button
                small
                kind="note"
                label="Ohne Fotos sichern"
                disabled={disabled}
                onPress={() => save("without-photos")}
              />
            </View>
          ) : null}
        </Said>
      ) : null}
      <LackingPhotos accountId={accountId} last={last} />
    </View>
  );
}

/**
 * Only which photos the last file lacks, as once the server deleted the account: no other save helps
 * then. `last` is where no other try brings them.
 */
export function LackingPhotos({
  accountId,
  last = false,
}: {
  readonly accountId: string;
  readonly last?: boolean;
}) {
  return Option.match(useLacking(accountId), {
    onNone: () => null,
    onSome: ({ missing, again }) => <Said text={Entries.lacking(missing, again && !last)} />,
  });
}

/** What the last file of `accountId` lacks, if any photo. */
const useLacking = (accountId: string) =>
  AsyncResult.value(useAtomValue(EntriesState.lacking(accountId))).pipe(
    Option.filter(({ missing }) => missing > 0),
  );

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
