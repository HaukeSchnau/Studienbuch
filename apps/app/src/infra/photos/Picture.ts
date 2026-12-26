import { SealedBlob } from "@stu/e2ee";
import type { Attachments } from "@stu/sync";
import { SyncClient } from "@stu/sync/client";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Base64 from "effect/encoding/Base64";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";

import { PhotoDrafts } from "./PhotoDrafts.ts";

export * as Picture from "./Picture.ts";

/** A photo as a screen can show it. */
export type Shown = Data.TaggedEnum<{
  /** The address holds the picture itself, so no file and no cache keeps it once the screen is gone. */
  Here: { readonly uri: string };
  /** On its way, or waiting for a connection. */
  Coming: {};
  /** The server has it no more. */
  Missing: {};
}>;

export const Shown = Data.taggedEnum<Shown>();

const read = Effect.fnUntraced(function* (ref: Attachments.Ref) {
  const drafted = yield* PhotoDrafts.sealed(ref.blob);

  const file = Option.isNone(drafted)
    ? yield* Effect.flatMap(SyncClient.Service, (sync) => sync.file(ref))
    : yield* SealedBlob.open(ref.key, drafted.value).pipe(
        Effect.match({
          onSuccess: (bytes) => SyncClient.File.Here({ bytes }),
          onFailure: () => SyncClient.File.Missing(),
        }),
      );

  return SyncClient.File.$match(file, {
    Here: ({ bytes }) => Shown.Here({ uri: `data:${ref.type};base64,${Base64.encode(bytes)}` }),
    Coming: () => Shown.Coming(),
    Missing: () => Shown.Missing(),
  });
});

/** The picture of a form's or a row's photo, again when it arrives. */
export const live = (ref: Attachments.Ref) => Reactivity.stream(read(ref), [SyncClient.keys.blobs]);
