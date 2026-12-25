import { useAtomValue } from "@effect/atom-react";
import { RefusedPhoto } from "@stu/domain-ui/homework/RefusedPhoto";
import type { Attachments } from "@stu/sync";
import { SyncClient } from "@stu/sync/client";
import * as Option from "effect/Option";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { useWindowInsets } from "../../ui/useWindowInsets.ts";
import { Refusals } from "../refusals/Refusals.tsx";
import { ReplacedCards } from "../replaced/ReplacedCards.tsx";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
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
          picture: (rejected) =>
            Option.getOrUndefined(
              Option.map(Refused.photo(rejected), (photo) => (
                <Photo accountId={accountId} photo={photo} />
              )),
            ),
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

/** The photo of a refused change, which the device still holds. */
function Photo({
  accountId,
  photo,
}: {
  readonly accountId: string;
  readonly photo: Attachments.Ref;
}) {
  const [shown] = useAtomValue(HomeworkPhotos.shown({ accountId, refs: [photo] }));
  const insets = useWindowInsets();
  const onFeel = useHaptics();

  return shown === undefined ? null : (
    <RefusedPhoto photo={shown} insets={insets} onFeel={onFeel} />
  );
}
