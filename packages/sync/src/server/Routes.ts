/**
 * The sync engine's HTTP routes: the ticket route, which checks the bearer session once, the
 * WebSocket at `Connection.socketPath`, which spends a ticket and serves the connection, and the
 * blobs at `Connection.blobPath`, which are plain HTTP so that no ciphertext travels as base64.
 */
import { type CryptoSuite, SealedBlob } from "@stu/e2ee";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import { Connection } from "../protocol/Connection.ts";
import { Blobs } from "./Blobs.ts";
import { Connections } from "./Connections.ts";
import { Ports } from "./Ports.ts";
import { Tickets } from "./Tickets.ts";

export * as Routes from "./Routes.ts";

const unauthorized = HttpServerResponse.empty({ status: 401 });

const ticketJson = HttpServerResponse.schemaJson(Connection.Ticket);

const status = (code: number) => HttpServerResponse.empty({ status: code });

/** Each upload holds a database connection while the bucket takes it, and pushes need theirs. */
const uploadsAtOnce = 6;

/** How long a phone on a slow network may take to send a blob. */
const uploadTimeout = "3 minutes";

class BodyTooLarge extends Schema.TaggedError<BodyTooLarge, { readonly brand: unique symbol }>()(
  "Routes.BodyTooLarge",
  {},
) {}

/**
 * The request's body, read until it passes the largest blob. The count is here because Effect's
 * `MaxBodySize` bounds a body only on Node, and Bun alone would take 128 MB.
 */
const bodyOf = Effect.fnUntraced(function* (request: HttpServerRequest.HttpServerRequest) {
  const announced = Number(request.headers["content-length"] ?? 0);

  if (announced > SealedBlob.maxSealed) return yield* BodyTooLarge.make();
  const chunks: Array<Uint8Array> = [];
  let length = 0;

  yield* Stream.runForEach(request.stream, (chunk) => {
    length += chunk.length;
    chunks.push(chunk);

    return length > SealedBlob.maxSealed ? Effect.fail(BodyTooLarge.make()) : Effect.void;
  });

  const body = new Uint8Array(length);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.length;
  }

  return body;
});

const decodeHash = Schema.decodeUnknownOption(SealedBlob.Hash);

const decodeUpload = Schema.decodeUnknownOption(Connection.Upload);

/** What the request's query says of its blob. */
const uploadOf = (request: HttpServerRequest.HttpServerRequest) =>
  Option.flatMap(HttpServerRequest.toURL(request), ({ searchParams }) =>
    decodeUpload({ space: searchParams.get("space"), at: searchParams.get("at") }),
  );

const hashOf = Effect.map(HttpRouter.params, ({ hash }) => decodeHash(hash));

export const layer = Layer.unwrap(
  Effect.gen(function* () {
    const resolver = yield* Ports.SessionResolver;
    const tickets = yield* Tickets.Service;
    const connections = yield* Connections.Service;
    const uploads = yield* Semaphore.make(uploadsAtOnce);

    const services = yield* Effect.context<
      SqlClient.SqlClient | Ports.Accounts | Ports.BlobStore | Ports.BlobQuota | CryptoSuite.Service
    >();

    // A database that is down answers like a bucket that is: the device tries again later.
    const unavailable = () => Effect.succeed(status(503));

    const upload = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* resolver.resolve(request.headers);

      if (Option.isNone(session)) return unauthorized;
      const hash = yield* hashOf;
      const from = uploadOf(request);

      if (Option.isNone(hash) || Option.isNone(from)) return status(400);
      const body = yield* Effect.timeoutOption(bodyOf(request), uploadTimeout);

      if (Option.isNone(body)) return status(408);

      yield* uploads.withPermit(
        Blobs.put(session.value.accountId, hash.value, body.value, from.value),
      );

      return status(204);
    }).pipe(
      Effect.catchTags({
        "Routes.BodyTooLarge": () => Effect.succeed(status(413)),
        "Blobs.NotTheBlob": () => Effect.succeed(status(400)),
        "Blobs.NotMember": () => Effect.succeed(status(403)),
        "Blobs.NotAllowed": () => Effect.succeed(status(423)),
        "Blobs.QuotaFull": () => Effect.succeed(status(507)),
        "Blobs.AccountGone": () => Effect.succeed(unauthorized),
        "BlobStore.BucketUnavailable": unavailable,
        SqlError: unavailable,
        // The connection broke while the body came in, so nobody reads the answer.
        HttpServerError: () => Effect.succeed(status(400)),
      }),
      Effect.provide(services),
    );

    const download = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* resolver.resolve(request.headers);

      if (Option.isNone(session)) return unauthorized;
      const hash = yield* hashOf;

      const ct = Option.isNone(hash)
        ? Option.none()
        : yield* Blobs.get(session.value.accountId, hash.value);

      return Option.match(ct, {
        onNone: () => status(404),
        onSome: (bytes) =>
          HttpServerResponse.uint8Array(bytes, {
            contentType: "application/octet-stream",
            // The device keeps its own copy in its database.
            headers: { "cache-control": "no-store" },
          }),
      });
    }).pipe(
      Effect.catchTags({ "BlobStore.BucketUnavailable": unavailable, SqlError: unavailable }),
      Effect.provide(services),
    );

    const ticket = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      const session = yield* resolver.resolve(request.headers);

      if (Option.isNone(session)) return unauthorized;

      const issued = yield* tickets.issue({ session: session.value, headers: request.headers });

      return yield* Effect.orDie(ticketJson({ ticket: issued }));
    });

    const socket = Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;

      const ticket = Option.flatMapNullishOr(HttpServerRequest.toURL(request), (url) =>
        url.searchParams.get("ticket"),
      );

      const admission = Option.isNone(ticket) ? Option.none() : yield* tickets.redeem(ticket.value);

      if (Option.isNone(admission)) return unauthorized;
      const upgraded = yield* Effect.orDie(request.upgrade);
      yield* connections.serve(admission.value.session, upgraded, admission.value.headers);

      return HttpServerResponse.empty();
    });

    return Layer.mergeAll(
      HttpRouter.add("POST", Connection.ticketPath, ticket),
      HttpRouter.add("GET", Connection.socketPath, socket),
      HttpRouter.add("PUT", Connection.blobPath, upload),
      HttpRouter.add("GET", Connection.blobPath, download),
    );
  }),
);
