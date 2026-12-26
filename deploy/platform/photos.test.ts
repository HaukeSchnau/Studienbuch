import { Credentials } from "@distilled.cloud/s3/Credentials";
import { Endpoint } from "@distilled.cloud/s3/Endpoint";
import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Photos from "./photos.ts";

/** The previews' bucket holding `keys`, listed two at a time, which refuses to delete `locked`. */
const bucket = (keys: Set<string>, locked?: string) =>
  Layer.mergeAll(
    Layer.succeed(Endpoint, Effect.succeed(Photos.endpoint)),
    Layer.succeed(
      Credentials,
      Effect.succeed({
        accessKeyId: Redacted.make("id"),
        secretAccessKey: Redacted.make("secret"),
        sessionToken: undefined,
        region: Photos.region,
      }),
    ),
    Layer.succeed(
      HttpClient.HttpClient,
      HttpClient.make((request, url) =>
        Effect.sync(() => {
          if (request.method === "DELETE") {
            const key = decodeURIComponent(url.pathname).replace(/^\/(urbs-[a-z-]+\/)?/, "");
            if (key === locked)
              return HttpClientResponse.fromWeb(request, new Response(null, { status: 403 }));
            keys.delete(key);
            return HttpClientResponse.fromWeb(request, new Response(null, { status: 204 }));
          }
          const prefix = url.searchParams.get("prefix") ?? "";
          const found = [...keys].filter((key) => key.startsWith(prefix)).slice(0, 2);
          const contents = found.map((key) => `<Contents><Key>${key}</Key></Contents>`).join("");
          return HttpClientResponse.fromWeb(
            request,
            new Response(`<ListBucketResult>${contents}</ListBucketResult>`),
          );
        }),
      ),
    ),
  );

describe("Photos.empty", () => {
  it.effect("deletes every photo of its preview and none of another's", () =>
    Effect.gen(function* () {
      const others = ["pr-1/blobs/a", "pr-70/blobs/a"];
      const keys = new Set([
        ...["a", "b", "c", "d", "e"].map((name) => `pr-7/blobs/${name}`),
        ...others,
      ]);

      yield* Photos.empty("pr-7/").pipe(Effect.provide(bucket(keys)));

      assert.deepStrictEqual([...keys], others);
    }),
  );

  // Then the preview's stage stays, and the nightly `reconcile-previews` tries again.
  it.effect("fails when a photo can't be deleted", () =>
    Effect.gen(function* () {
      const keys = new Set(["pr-7/blobs/a", "pr-7/blobs/b"]);

      const exit = yield* Effect.exit(
        Photos.empty("pr-7/").pipe(Effect.provide(bucket(keys, "pr-7/blobs/b"))),
      );

      assert.isTrue(Exit.isFailure(exit));
      assert.isTrue(keys.has("pr-7/blobs/b"));
    }),
  );

  it.effect("refuses anything but a whole preview's prefix", () =>
    Effect.gen(function* () {
      const keys = new Set(["pr-7/blobs/a", "pr-70/blobs/a"]);

      for (const prefix of ["", "pr-7", "pr-", "/", "blobs/"]) {
        const exit = yield* Effect.exit(Photos.empty(prefix).pipe(Effect.provide(bucket(keys))));
        assert.isTrue(Exit.isFailure(exit), prefix);
      }
      assert.strictEqual(keys.size, 2);
    }),
  );
});
