import { useAtomValue } from "@effect/atom-react";
import { Alert } from "@stu/ui/Alert";
import { Arrive } from "@stu/ui/Arrive";
import { Note } from "@stu/ui/Note";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { Entries } from "./Entries.ts";
import { EntriesState } from "./EntriesState.ts";

/**
 * Says which photos the PDF saved last lacks, on the screen that offered it: many open the file only
 * once the account is gone, and the photo with it. `last` is where no other try helps: the last step at
 * a school's end, and once the server deleted the account.
 */
export function LackingPhotos({
  accountId,
  last = false,
}: {
  readonly accountId: string;
  readonly last?: boolean;
}) {
  const { color } = Theme.useTheme();
  const saving = useAtomValue(EntriesState.save(accountId)).waiting;

  const lacking = AsyncResult.value(useAtomValue(EntriesState.lacking(accountId))).pipe(
    Option.filter(({ missing }) => missing > 0 && !saving),
  );

  return Option.match(lacking, {
    onNone: () => null,
    onSome: ({ missing, again }) => {
      const text = Entries.lacking(missing, again && !last);

      return (
        <Arrive from="above" duration={320}>
          <Note>
            <Alert announcement={text}>
              <Text variant="subhead" weight="bold" style={{ color: color.noteInk }}>
                {text}
              </Text>
            </Alert>
          </Note>
        </Arrive>
      );
    },
  });
}
