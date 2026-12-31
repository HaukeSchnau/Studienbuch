import type { Attachments } from "@stu/sync";
import { SyncClient } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Stream from "effect/Stream";

import type { Pdf } from "../pdf/Pdf.ts";
import { Jpeg } from "./Jpeg.ts";

export * as PhotoFiles from "./PhotoFiles.ts";

/** How long a file with photos waits for those on their way, all of them together. */
const patience = Duration.seconds(20);

const image = (file: SyncClient.File) =>
  file._tag === "Here"
    ? Option.map(Jpeg.frameOf(file.bytes), (frame): Pdf.Image => ({ jpeg: file.bytes, ...frame }))
    : Option.none();

export interface Read {
  readonly found: ReadonlyMap<string, Pdf.Image>;
  /** The device asked the server for some, so making the file sent something. */
  readonly asked: boolean;
  /** Another try may bring those that lack: the server hasn't said that it has none of them. */
  readonly again: boolean;
}

/** For a PDF that goes without its photos, which are then never read. */
export const leftOut = { found: new Map<string, Pdf.Image>(), asked: false, leftOut: true };

/**
 * The photos of `refs` for a PDF, by their blob. One the device lacks is fetched while it has a
 * connection, `within` that time. Whatever else is wrong with a photo, it is only left out.
 */
export const read = Effect.fn("PhotoFiles.read")(function* (
  refs: ReadonlyArray<Attachments.Ref>,
  within: Duration.Duration = patience,
) {
  const sync = yield* SyncClient.Service;
  const found = new Map<string, Pdf.Image>();
  const { connection } = yield* sync.status.get;
  const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(within);
  const coming: Array<Attachments.Ref> = [];
  let gone = 0;

  const keep = (ref: Attachments.Ref, file: SyncClient.File) =>
    Option.match(image(file), {
      onNone: () => {
        gone += 1;
      },
      onSome: (read) => {
        found.set(ref.blob, read);
      },
    });

  // Where the device's database fails on one, the others still make the file.
  const open = (ref: Attachments.Ref) =>
    sync
      .file(ref)
      .pipe(Effect.catchTags({ SqlError: () => Effect.succeed({ _tag: "Unread" as const }) }));

  // One after another, as each is opened whole in memory.
  for (const ref of refs) {
    const file = yield* open(ref);

    if (file._tag === "Coming") coming.push(ref);
    else if (file._tag !== "Unread") keep(ref, file);
  }

  const online = connection === "online";

  for (const ref of online ? coming : []) {
    const left = Math.max(0, until - (yield* Clock.currentTimeMillis));

    const file = yield* Reactivity.stream(open(ref), [SyncClient.keys.blobs]).pipe(
      Stream.filter(({ _tag }) => _tag !== "Coming"),
      Stream.runHead,
      Effect.timeoutOption(Duration.millis(left)),
      // A slow one takes all the time, and those after it may have come meanwhile.
      Effect.flatMap((settled) =>
        Option.match(Option.flatten(settled), {
          onNone: () => open(ref),
          onSome: Effect.succeed,
        }),
      ),
    );

    if (file._tag !== "Coming" && file._tag !== "Unread") keep(ref, file);
  }

  return {
    found,
    asked: online && coming.length > 0,
    again: found.size + gone < refs.length,
  } satisfies Read;
});
