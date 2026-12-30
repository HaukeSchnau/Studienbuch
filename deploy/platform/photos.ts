import * as S3 from "@distilled.cloud/s3";
import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import { Resource } from "alchemy";
import * as Provider from "alchemy/Provider";
import { Stage } from "alchemy/Stage";
import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import { readFile } from "node:fs/promises";

/** Scaleway in Paris. Only the server may talk to it, since it logs every caller's address. */
export const endpoint = "https://s3.fr-par.scw.cloud";
export const region = "fr-par";

/** The bucket of a photo store, as fleet's `studienbuch-eu-setup` names it. */
export const bucketOf = (store: "beta" | "previews") => `urbs-studienbuch-photos-${store}`;

/**
 * Deletes every object below a preview's prefix, a page at a time. All previews share one bucket, so
 * anything but a whole prefix would take other previews' photos too.
 */
export const empty = (prefix: string): ReturnType<typeof emptyPrefix> =>
  /^pr-[1-9][0-9]*\/$/.test(prefix)
    ? emptyPrefix(prefix)
    : Effect.die(`${JSON.stringify(prefix)} is no preview's prefix`);

const emptyPrefix = Effect.fn(function* (prefix: string) {
  const Bucket = bucketOf("previews");

  for (;;) {
    const { Contents = [] } = yield* S3.listObjectsV2({ Bucket, Prefix: prefix });
    if (Contents.length === 0) return;

    yield* Effect.forEach(
      Contents.flatMap(({ Key }) => (Key === undefined ? [] : [Key])),
      (Key) => S3.deleteObject({ Bucket, Key }),
      { concurrency: 8, discard: true },
    );
  }
});

const secretFile = (name: string) =>
  Config.String(name).pipe(
    Effect.flatMap((path) => Effect.tryPromise(() => readFile(path, "utf8"))),
    Effect.map((text) => Redacted.make(text.trim())),
  );

/** Scaleway with the previews' key, from the files Calder names (`.calder/ci.ts`). */
const previews = Layer.unwrap(
  Effect.gen(function* () {
    const accessKeyId = yield* secretFile("PREVIEW_PHOTOS_ACCESS_KEY_ID_FILE");
    const secretAccessKey = yield* secretFile("PREVIEW_PHOTOS_SECRET_ACCESS_KEY_FILE");

    return Layer.mergeAll(
      FetchHttpClient.layer,
      Layer.succeed(Endpoint, Effect.succeed(endpoint)),
      Layer.succeed(
        Credentials,
        Effect.succeed({ accessKeyId, secretAccessKey, sessionToken: undefined, region }),
      ),
    );
  }),
);

/**
 * A preview's photos: what lies below its stage's `prefix` in the previews' bucket. The preview's server
 * writes them, and they go with the preview. The server takes its prefix from here, so Alchemy deletes
 * the server first and nothing writes there any more.
 */
export type PreviewPhotos = Resource<
  "Studienbuch.PreviewPhotos",
  Record<never, never>,
  { readonly prefix: string },
  never,
  Providers
>;

export const PreviewPhotos = Resource<PreviewPhotos>("Studienbuch.PreviewPhotos");

const PreviewPhotosProvider = Provider.effect(
  PreviewPhotos,
  Effect.gen(function* () {
    // From the stage at hand and never from saved state, which could name another preview's prefix.
    const prefix = `${yield* Stage}/`;

    return PreviewPhotos.Provider.of({
      list: () => Effect.succeed([]),
      // An unchanged resource hands the server what the state saved, so a wrong prefix there is a change.
      diff: ({ output }) =>
        Effect.succeed(output?.prefix === prefix ? undefined : { action: "update" }),
      // Also when the state lost what it knew of them, so that a preview's end still deletes them.
      read: () => Effect.succeed({ prefix }),
      reconcile: () => Effect.succeed({ prefix }),
      delete: () => empty(prefix).pipe(Effect.timeout("10 minutes"), Effect.provide(previews)),
    });
  }),
);

export class Providers extends Provider.ProviderCollection<Providers>()("Studienbuch") {}

export const providers = Layer.effect(Providers, Provider.collection([PreviewPhotos])).pipe(
  Layer.provide(PreviewPhotosProvider),
);
