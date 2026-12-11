import { eq } from "drizzle-orm";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Deployment } from "../infra/config/Deployment.ts";
import { Database } from "../infra/database/Database.ts";
import { Release } from "./Release.ts";
import { UpdatesTables } from "./UpdatesTables.ts";

export * as Updates from "./Updates.ts";

/**
 * The Expo Updates protocol's server (ADR 0041): native builds ask `/api/updates/manifest` at
 * launch and download what it names from `/api/updates/assets/<key>`. It serves the signed release
 * `serve --updates` names, and answers "no update" without one, as previews and dev instances do.
 * It reads two headers, `expo-platform` and `expo-runtime-version`, and keeps none.
 */

/** Whether an operator rolled back the revision's update. */
export const isRolledBack = Effect.fn("Updates.isRolledBack")(function* (revision: string) {
  const db = yield* Database.Drizzle;

  const rows = yield* db
    .select({ revision: UpdatesTables.updateRollback.revision })
    .from(UpdatesTables.updateRollback)
    .where(eq(UpdatesTables.updateRollback.revision, revision));

  return rows.length > 0;
});

/** Phones drop the revision's update and run their binary's bundle from their next launch. */
export const rollBack = Effect.fn("Updates.rollBack")(function* (revision: string) {
  const db = yield* Database.Drizzle;
  const rolledBackAt = DateTime.toDateUtc(yield* DateTime.now);
  yield* db
    .insert(UpdatesTables.updateRollback)
    .values({ revision, rolledBackAt })
    .onConflictDoNothing();
});

/** Phones take the revision's update again. */
export const resume = Effect.fn("Updates.resume")(function* (revision: string) {
  const db = yield* Database.Drizzle;
  yield* db
    .delete(UpdatesTables.updateRollback)
    .where(eq(UpdatesTables.updateRollback.revision, revision));
});

// The protocol's response headers. A phone that asks again later must ask the server again.
const protocol = {
  "expo-protocol-version": "1",
  "expo-sfv-version": "0",
  "cache-control": "private, max-age=0",
};

const noUpdate = HttpServerResponse.empty({ status: 204, headers: protocol });

// A part ends at CRLF, two dashes and the boundary. The signed documents are compact JSON, which
// holds no raw line break, so no boundary can occur inside one.
const boundary = "studienbuch-update";

/** One signed part of a `multipart/mixed` answer, as expo-updates parses it. */
const multipart = (name: "manifest" | "directive", part: Release.Signed) => {
  const encoder = new TextEncoder();

  const head = encoder.encode(
    [
      `--${boundary}`,
      "content-type: application/json; charset=utf-8",
      `content-disposition: form-data; name="${name}"`,
      `expo-signature: ${part.signature}`,
      "",
      "",
    ].join("\r\n"),
  );

  const tail = encoder.encode(`\r\n--${boundary}--\r\n`);
  const body = new Uint8Array(head.length + part.body.length + tail.length);
  body.set(head);
  body.set(part.body, head.length);
  body.set(tail, head.length + part.body.length);

  return HttpServerResponse.uint8Array(body, {
    contentType: `multipart/mixed; boundary=${boundary}`,
    headers: protocol,
  });
};

const decodePlatform = Schema.decodeUnknownOption(Release.Platform);

const routes = (release: Option.Option<Release.Loaded>) =>
  Layer.mergeAll(
    HttpRouter.add(
      "GET",
      "/api/updates/manifest",
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;

        const update = Option.flatMap(release, (loaded) =>
          Option.map(
            decodePlatform(request.headers["expo-platform"]),
            (platform) => loaded.updates[platform],
          ),
        );

        // A binary with other native code keeps its own bundle.
        if (
          Option.isNone(update) ||
          update.value.runtimeVersion !== request.headers["expo-runtime-version"]
        ) {
          return noUpdate;
        }

        const { revision } = yield* Deployment.Current;

        return (yield* isRolledBack(revision))
          ? multipart("directive", update.value.rollback)
          : multipart("manifest", update.value.manifest);
      }),
    ),
    HttpRouter.add(
      "GET",
      "/api/updates/assets/:key",
      Effect.gen(function* () {
        const { key = "" } = yield* HttpRouter.params;

        const found = Option.flatMap(release, (loaded) =>
          Option.map(Option.fromUndefinedOr(loaded.assets.get(key)), (contentType) => ({
            path: loaded.assetPath(key),
            contentType,
          })),
        );

        if (Option.isNone(found)) return HttpServerResponse.empty({ status: 404 });

        // No cache lifetime, so the server's no-store applies: expo-updates keeps each file itself,
        // and an HTTP cache would keep bytes a taken-over server once sent under a key for a year.
        return yield* HttpServerResponse.file(found.value.path, {
          contentType: found.value.contentType,
        });
      }),
    ),
  );

/** The routes, serving the release in `dir` when there is one. */
export const layer = (dir: Option.Option<string>) =>
  dir.pipe(Option.map(Release.load), Effect.transposeOption, Effect.map(routes), Layer.unwrap);
