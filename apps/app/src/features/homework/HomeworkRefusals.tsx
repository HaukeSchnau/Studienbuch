import { Refusals } from "../refusals/Refusals.tsx";
import type { HomeworkState } from "./HomeworkState.ts";
import { Refused } from "./Refused.ts";

/** The refused changes to the notebook's homework as cards, on every homework screen. */
export function HomeworkRefusals({
  accountId,
  reading,
}: {
  readonly accountId: string;
  readonly reading: HomeworkState.Reading;
}) {
  const titles = new Map(reading.homework.map((each) => [each.id, each.title]));

  return (
    <Refusals
      accountId={accountId}
      refusals={reading.refusals}
      area={{
        change: (rejected, created) =>
          Refused.change(rejected, Refused.withCreated(titles, created)),
        kept: Refused.kept,
        canRetry: (rejected) => Refused.canRetry(rejected, titles),
        holds: (id) => titles.has(id),
        settles: Refused.settles,
      }}
    />
  );
}
