import type { CivilTime } from "@stu/core";

import { Refusals } from "../refusals/Refusals.tsx";
import { ReplacedCards } from "../replaced/ReplacedCards.tsx";
import { AbsenceRefused } from "./AbsenceRefused.ts";
import { AbsenceReplaced } from "./AbsenceReplaced.ts";
import type { AbsencesState } from "./AbsencesState.ts";

/** The refused absence changes and the replaced versions, on the Übersicht and the Fehlzeiten page. */
export function AbsenceRefusals({
  accountId,
  reading,
  today,
}: {
  readonly accountId: string;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
}) {
  const { courses, codes, absences } = reading;

  return (
    <>
      <Refusals
        accountId={accountId}
        refusals={reading.refusals}
        area={{
          change: (rejected, created) =>
            AbsenceRefused.change(
              rejected,
              { courses, codes, absences: AbsenceRefused.withCreated(absences, created) },
              today,
            ),
          kept: AbsenceRefused.kept,
          canRetry: (rejected) => AbsenceRefused.canRetry(rejected, reading),
          holds: (id) => absences.some((each) => each.id === id),
        }}
      />
      <ReplacedCards accountId={accountId} cards={AbsenceReplaced.all(reading, today)} />
    </>
  );
}
