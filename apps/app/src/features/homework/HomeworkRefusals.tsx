import { SyncClient } from "@stu/sync/client";

import { Refusals } from "../refusals/Refusals.tsx";
import { ReplacedCards } from "../replaced/ReplacedCards.tsx";
import { HomeworkReplaced } from "./HomeworkReplaced.ts";
import type { HomeworkState } from "./HomeworkState.ts";
import { Refused } from "./Refused.ts";

/** The refused changes to the notebook's homework and its replaced versions, on every homework screen. */
export function HomeworkRefusals({
  accountId,
  reading,
}: {
  readonly accountId: string;
  readonly reading: HomeworkState.Reading;
}) {
  const titles = new Map(reading.homework.map((each) => [each.id, each.title]));

  return (
    <>
      <Refusals
        accountId={accountId}
        refusals={reading.refusals}
        area={{
          change: (rejected, created) =>
            Refused.change(rejected, Refused.withCreated(titles, created)),
          kept: Refused.kept,
          canRetry: (rejected) => Refused.canRetry(rejected, titles),
          waits: (rejected) => SyncClient.waitsForNewer(rejected, reading.replacedAnywhere),
          holds: (id) => titles.has(id),
          settles: Refused.settles,
        }}
      />
      <ReplacedCards accountId={accountId} cards={HomeworkReplaced.all(reading)} />
    </>
  );
}
