import { Refusals } from "../refusals/Refusals.tsx";
import { ReplacedCards } from "../replaced/ReplacedCards.tsx";
import { GradeRefused } from "./GradeRefused.ts";
import { GradeReplaced } from "./GradeReplaced.ts";
import type { GradesState } from "./GradesState.ts";

/** The refused grade changes and the replaced versions of notes, on every Noten screen. */
export function GradeRefusals({
  accountId,
  reading,
}: {
  readonly accountId: string;
  readonly reading: GradesState.Reading;
}) {
  const { courses, terms, grades } = reading;

  return (
    <>
      <Refusals
        accountId={accountId}
        refusals={reading.refusals}
        area={{
          change: (rejected, created) =>
            GradeRefused.change(rejected, {
              courses,
              terms,
              grades: GradeRefused.withCreated(grades, created),
            }),
          kept: GradeRefused.kept,
          canRetry: (rejected) => GradeRefused.canRetry(rejected, reading),
          holds: (id) => grades.some((each) => each.id === id),
        }}
      />
      <ReplacedCards accountId={accountId} cards={GradeReplaced.all(reading)} />
    </>
  );
}
