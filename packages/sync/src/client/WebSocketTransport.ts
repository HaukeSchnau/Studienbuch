/**
 * The engine's own `Transport`: a single-use ticket from the ticket route, then the WebSocket
 * with the ticket in its URL (`Connection`). `fromSocket` is the part the simulation and the Sync
 * Lab share with it: an open socket to `Protocol.Rpcs`, without Effect RPC's own reconnects.
 */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import type * as HttpClientError from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import { Connection } from "../protocol/Connection.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Ports } from "./Ports.ts";

export * as WebSocketTransport from "./WebSocketTransport.ts";

/** What a connection ended with when no close frame came, as browsers report it. */
export const abnormalClosure = 1006;

/** Pings go out this often, and a connection silent for `pingTimeout` ends as 1006. */
export const pingInterval = "5 seconds";

export const pingTimeout = "10 seconds";

const closeCode = (error: Socket.SocketError) =>
  error.reason._tag === "SocketCloseError" ? error.reason.code : abnormalClosure;

/**
 * The client's end of one connection over `socket`, which its scope closes. `closed` completes
 * with the socket's close code, before the calls in flight fail. Nothing here reconnects: the
 * supervisor does.
 */
export const fromSocket = Effect.fnUntraced(function* (
  socket: Socket.Socket,
  blobs: Ports.BlobRemote,
) {
  const closed = yield* Deferred.make<number>();
  const end = (code: number) => Effect.asVoid(Deferred.succeed(closed, code));
  const ended = (error: Socket.SocketError) => error.pipe(closeCode, end);

  const watched = Socket.make({
    reader: socket.reader.pipe(
      Effect.map((reader) => ({ ...reader, pull: Effect.tapError(reader.pull, ended) })),
      Effect.tapError(ended),
    ),
    writer: socket.writer,
  });

  const protocol = yield* RpcClient.makeProtocolSocket({
    retryTransientErrors: false,
    retryPolicy: Schedule.recurs(0),
    pingInterval,
    pingTimeout,
    onPingTimeout: end(abnormalClosure),
  }).pipe(
    Effect.provideService(Socket.Socket, watched),
    Effect.provideService(RpcClient.ConnectionHooks, {
      onConnect: Effect.void,
      onDisconnect: end(abnormalClosure),
    }),
    Effect.provide(Protocol.serialization),
  );

  return { protocol, closed: Deferred.await(closed), blobs } satisfies Ports.Connected;
});

const decodeTicket = Schema.decodeUnknownEffect(Connection.Ticket);

/** How long the ticket route may take before the attempt counts as `unreachable`. */
export const ticketTimeout = "15 seconds";

/** How long one blob may take. The largest needs 100 s at 40 KB/s. */
export const transferTimeout = "3 minutes";

/** The blob routes of `origin` (`Connection.blobPath`) as the session of `token`. */
export const blobs = (
  http: HttpClient.HttpClient,
  origin: URL,
  token: Redacted.Redacted,
): Ports.BlobRemote => {
  const unreachable = () => Ports.TransferFailed.make({ reason: "unreachable" });

  const within = <A>(
    effect: Effect.Effect<A, Ports.TransferFailed | HttpClientError.HttpClientError>,
  ) =>
    effect.pipe(
      Effect.timeoutOrElse({
        duration: transferTimeout,
        orElse: () => Effect.fail(unreachable()),
      }),
      Effect.catchTags({ HttpClientError: () => Effect.fail(unreachable()) }),
    );

  return {
    upload: Effect.fnUntraced(function* (hash, ct, from) {
      const { status } = yield* http.execute(
        HttpClientRequest.put(Connection.uploadUrl(origin, hash, from)).pipe(
          HttpClientRequest.bearerToken(token),
          HttpClientRequest.bodyUint8Array(ct, "application/octet-stream"),
        ),
      );

      if (status === 423) return yield* Ports.TransferFailed.make({ reason: "not-allowed" });

      if (status === 507) return yield* Ports.TransferFailed.make({ reason: "quota-full" });

      if (status === 403) return yield* Ports.TransferFailed.make({ reason: "not-member" });

      if (status !== 204) return yield* unreachable();
    }, within),
    download: Effect.fnUntraced(function* (hash) {
      const response = yield* http.execute(
        HttpClientRequest.get(Connection.blobUrl(origin, hash)).pipe(
          HttpClientRequest.bearerToken(token),
        ),
      );

      if (response.status === 404) return Option.none<Uint8Array>();

      if (response.status !== 200) return yield* unreachable();

      return Option.some(new Uint8Array(yield* response.arrayBuffer));
    }, within),
  };
};

/** Fetches a ticket with the session's bearer token and opens the socket with it. */
export const layer = Layer.effect(
  Ports.Transport,
  Effect.gen(function* () {
    const server = yield* Ports.Server;
    const http = yield* HttpClient.HttpClient;
    const webSocket = yield* Socket.WebSocketConstructor;

    const unreachable = () => Ports.ConnectFailed.make({ reason: "unreachable" });
    const sessionEnded = () => Ports.ConnectFailed.make({ reason: "session-ended" });

    const ticket = Effect.fnUntraced(function* (token: Redacted.Redacted) {
      const response = yield* http
        .execute(
          HttpClientRequest.post(new URL(Connection.ticketPath, server.origin)).pipe(
            HttpClientRequest.bearerToken(token),
          ),
        )
        .pipe(Effect.catchTags({ HttpClientError: () => Effect.fail(unreachable()) }));

      if (response.status === 401) return yield* sessionEnded();

      if (response.status !== 200) return yield* unreachable();

      const body = yield* Effect.flatMap(response.json, decodeTicket).pipe(
        Effect.catchTags({
          HttpClientError: () => Effect.fail(unreachable()),
          SchemaError: () => Effect.fail(unreachable()),
        }),
      );

      return body.ticket;
    });

    // A ticket route that never answers would hold the supervisor's attempt forever.
    const timelyTicket = (token: Redacted.Redacted) =>
      Effect.timeoutOption(ticket(token), ticketTimeout).pipe(
        Effect.flatMap(Effect.fromOption),
        Effect.catchTags({ NoSuchElementError: () => Effect.fail(unreachable()) }),
      );

    return Ports.Transport.of({
      connect: Effect.fnUntraced(function* (token) {
        const url = Connection.socketUrl(server.origin, yield* timelyTicket(token));

        const socket = yield* Socket.makeWebSocket(url.href, { openTimeout: "15 seconds" }).pipe(
          Effect.provideService(Socket.WebSocketConstructor, webSocket),
        );

        return yield* fromSocket(socket, blobs(http, server.origin, token));
      }),
    });
  }),
);
