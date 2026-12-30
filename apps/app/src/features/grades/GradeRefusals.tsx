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
  return (
    <>
      <Refusals
        accountId={accountId}
        refusals={reading.refusals}
        area={{
          ...GradeRefused.words(reading),
          canRetry: (rejected) => GradeRefused.canRetry(rejected, reading),
        }}
      />
      <ReplacedCards accountId={accountId} cards={GradeReplaced.all(reading)} />
    </>
  );
}
