import { useAtomValue } from "@effect/atom-react";
import { NotePhotos } from "@stu/domain-ui/homework/NotePhotos";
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

  const photos = useAtomValue(
    HomeworkPhotos.shown({
      accountId,
      refs: reading.replaced.flatMap(({ row }) => row.attachments ?? []),
    }),
  );

  const gone = new Set(
    photos.flatMap(({ id, picture }) => (picture._tag === "Missing" ? [id] : [])),
  );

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
                <Photos accountId={accountId} refs={[photo]} />
              )),
            ),
          canRetry: (rejected) => Refused.canRetry(rejected, titles),
          waits: (rejected) => SyncClient.waitsForNewer(rejected, reading.replacedAnywhere),
          holds: (id) => titles.has(id),
          settles: Refused.settles,
        }}
      />
      <ReplacedCards
        accountId={accountId}
        cards={HomeworkReplaced.all({ ...reading, gone: (blob) => gone.has(blob) })}
        pictures={(refs) =>
          refs.length === 0 ? null : <Photos accountId={accountId} refs={refs} />
        }
      />
    </>
  );
}

/** The photos of a refused change, which the device still holds, or of a replaced homework. */
function Photos({
  accountId,
  refs,
}: {
  readonly accountId: string;
  readonly refs: ReadonlyArray<Attachments.Ref>;
}) {
  const photos = useAtomValue(HomeworkPhotos.shown({ accountId, refs }));
  const insets = useWindowInsets();
  const onFeel = useHaptics();

  return <NotePhotos photos={photos} insets={insets} onFeel={onFeel} />;
}
