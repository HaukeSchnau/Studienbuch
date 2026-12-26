import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Homework } from "@stu/core";
import { HomeworkPhoto } from "@stu/domain-ui/homework/HomeworkPhoto";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import type { Attachments } from "@stu/sync";
import { useStableCallback } from "@stu/ui/useStableCallback";
import * as Option from "effect/Option";
import { useEffect, useState } from "react";

import { keepsOwnCopy } from "../../infra/photos/platform.ts";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
import { PhotosOffered } from "./PhotosOffered.ts";

const { Unreadable, TooLarge } = HomeworkPhoto.sentences;

const sentences: ReadonlyMap<string, string> = new Map([
  ["Photos.Unreadable", Unreadable],
  ["SealedBlob.TooLarge", TooLarge],
]);

/** Whether a save waited for a photo that then couldn't be added. */
export const isPhotoProblem = (tag: string) => sentences.has(tag);

/** The sentence for a photo that couldn't be added, by the tag of what went wrong. */
const photoProblem = (tag: string) => sentences.get(tag) ?? RefusalText.sentence({ _tag: tag });

/**
 * The photos of a sheet's draft or of a homework, for the screen that shows them, with the way to one
 * more while there is room for it and the account may.
 */
export function usePhotos({
  accountId,
  place,
  refs,
}: {
  readonly accountId: string;
  readonly place: HomeworkPhotos.Place;
  readonly refs: ReadonlyArray<Attachments.Ref>;
}) {
  const photos = useAtomValue(HomeworkPhotos.shown({ accountId, refs }));
  const [{ running, problem }, leave] = useAtom(HomeworkPhotos.state({ accountId, place }));
  const offered = useAtomValue(PhotosOffered.offered(accountId));
  const choose = useAtomSet(HomeworkPhotos.choose(accountId));
  const left = useStableCallback(() => leave());

  // A sentence about a photo that failed goes with the screen that showed it.
  useEffect(() => left, [left]);

  return {
    photos,
    reading: running,
    problem: Option.getOrUndefined(Option.map(problem, photoProblem)),
    ownCopy: keepsOwnCopy,
    onChoose:
      offered && refs.length < Homework.maxPhotos
        ? () => choose({ source: "file", place })
        : undefined,
  };
}

/**
 * The photos a sheet shows: its draft's, and once they were `sent`, those of that moment. A save takes
 * them out of the draft before the sheet has gone, and they go with the sheet.
 */
export function useChosen(refs: ReadonlyArray<Attachments.Ref>, sent: boolean) {
  const [kept, setKept] = useState(refs);

  if (!sent && kept !== refs) setKept(refs);

  return sent ? kept : refs;
}
