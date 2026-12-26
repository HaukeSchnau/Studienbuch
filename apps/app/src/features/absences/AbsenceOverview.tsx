import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { AbsenceGlance } from "@stu/domain-ui/absence/AbsenceGlance";
import * as Option from "effect/Option";
import { useIsFocused, useRouter } from "expo-router";

import { screenReaderOn } from "../../infra/accessibility/screen-reader.ts";
import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceRefusals } from "./AbsenceRefusals.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * Fehlzeiten on the Übersicht, what is open first, with the refused absence changes above it, which
 * wait there until the student picks what happens to them.
 */
export function AbsenceOverview({
  accountId,
  column,
}: {
  readonly accountId: string;
  /** `AbsenceGlanceProps.column` */
  readonly column: boolean;
}) {
  const router = useRouter();
  const haptic = useHaptics();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const teachers = useAtomValue(AbsencesState.teachers(accountId));
  const settle = useAtomSet(AbsencesState.settleExam(accountId));
  const [landed, setLanded] = useAtom(AbsencesState.landed);
  const visible = useIsFocused();
  const reader = useAtomValue(screenReaderOn);

  return Option.match(
    Option.flatMap(status, (current) =>
      Option.map(current.reading, (reading) => ({ ...current, reading })),
    ),
    {
      onNone: () => null,
      onSome: ({ today, readable, locked, reading }) =>
        readable || locked ? (
          <>
            <AbsenceRefusals accountId={accountId} reading={reading} today={today} />
            <AbsenceGlance
              board={readable ? AbsenceBook.board({ ...reading, teachers }, today) : undefined}
              today={today}
              visible={visible}
              reader={reader}
              landed={landed}
              column={column}
              onStamp={() => {
                haptic("success");
                setLanded(landed + 1);
              }}
              onAdd={readable ? () => router.push(AbsencesRoutes.add()) : undefined}
              onAll={() => router.push(AbsencesRoutes.list)}
              onOpen={(id) => router.push(AbsencesRoutes.signatures(id))}
              onSign={(id, signer) => router.push(AbsencesRoutes.sign(id, signer))}
              onSettle={(exam, settled) => {
                // The stamp has its own as it lands.
                if (!settled) haptic("light");

                settle({ notebook: reading.notebook, exam, settled });
              }}
            />
          </>
        ) : null,
    },
  );
}
