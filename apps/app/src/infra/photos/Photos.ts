import type { Attachments } from "@stu/sync";
import { SealedBlob } from "@stu/e2ee";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Jpeg } from "./Jpeg.ts";

export * as Photos from "./Photos.ts";

/** Where a photo comes from: the browser's own choice, which on a phone offers its camera too. */
export type Source = "file";

/** A photo as the platform encoded it: upright, and at most `longestEdge` pixels long. */
export interface Taken {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
}

/** The longest edge of a photo. Small handwriting on a photographed board stays readable. */
export const longestEdge = 2048;

/** JPEG's quality, from 0 to 1. */
export const quality = 0.75;

/** The platform can't open the picture, as a browser that knows no HEIC. */
export class Unreadable extends Schema.TaggedError<Unreadable, { readonly brand: unique symbol }>()(
  "Photos.Unreadable",
  {},
) {}

/** Takes photos. `platform.web.ts` asks the browser; `platform.ts` can't yet. */
export class Service extends Context.Service<
  Service,
  {
    /** What the student may choose from. None where the app can't take photos. */
    readonly sources: ReadonlyArray<Source>;
    /** Lets the student choose. `None` when they cancel, else the work of reading the photo. */
    readonly pick: (
      source: Source,
    ) => Effect.Effect<Option.Option<Effect.Effect<Taken, Unreadable>>>;
  }
>()("@stu/app/infra/photos/Photos/Service") {}

/** A photo as it leaves the device, and what its homework says of it. */
export interface Sealed {
  readonly ref: Attachments.Ref;
  readonly ct: Uint8Array;
}

/** Strips a photo of its metadata, whatever encoded it, and seals it. Nothing else seals one. */
export const seal = Effect.fn("Photos.seal")(function* ({ jpeg, width, height }: Taken) {
  const bare = yield* Effect.mapError(Effect.fromResult(Jpeg.strip(jpeg)), () => Unreadable.make());
  const { hash, key, ct } = yield* SealedBlob.seal(bare);

  return { ref: { blob: hash, key, type: "image/jpeg", width, height }, ct } satisfies Sealed;
});

/** The size of a `width` by `height` picture once it fits into a photo. It never grows. */
export const fitted = (width: number, height: number) => {
  const scale = Math.min(1, longestEdge / Math.max(width, height));

  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};
