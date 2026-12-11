/**
 * The simulated network. Each connection a device opens is a new `Link`, and the server end runs
 * `serve`, the server engine's entry for one WebSocket. Links live in the network's scope, so a
 * device that closes its connection closes its socket, and the server sees the close frame.
 */
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import type * as RpcMessage from "effect/rpc/RpcMessage";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import type { Ports } from "../client/Ports.ts";
import { WebSocketTransport } from "../client/WebSocketTransport.ts";
import { Connections } from "../server/Connections.ts";
import type { Ports as ServerPorts } from "../server/Ports.ts";
import { Link } from "./Link.ts";

export * as Network from "./Network.ts";

/** One frame as it reached the other end. */
export interface Frame {
  readonly device: string;
  readonly direction: Link.Direction;
  readonly data: string | Uint8Array;
}

/** The server's side of one connection. It returns when the connection has ended. */
export type Serve = (
  session: ServerPorts.ResolvedSession,
  socket: Socket.Socket,
) => Effect.Effect<void, never, Scope.Scope>;

export interface Device {
  readonly id: string;
  readonly session: ServerPorts.ResolvedSession;
}

/**
 * Rows per pull page in the simulation, small enough that a pull spans pages and a crash can land
 * between them. The device asks for `Replication.pageRows`, and the network rewrites the limit.
 */
export const pageRows = 2;

const PushRequest = Schema.TaggedStruct("Request", {
  id: Schema.Union([Schema.String, Schema.Finite]),
  tag: Schema.Literal("Sync.push"),
  payload: Schema.Unknown,
  headers: Schema.Array(Schema.Tuple([Schema.String, Schema.String])),
});

const decodeFrame = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Json));

const decodePush = Schema.decodeUnknownOption(PushRequest);

/** The push requests a frame carries. A frame holds one message or an array of them. */
export const pushRequests = (
  data: string | Uint8Array,
): ReadonlyArray<RpcMessage.RequestEncoded> => {
  const messages = Option.match(decodeFrame(Predicate.isString(data) ? data : ""), {
    onNone: () => [],
    onSome: (json) => (Array.isArray(json) ? json : [json]),
  });

  return messages.flatMap((message) =>
    Option.match(decodePush(message), {
      onNone: () => [],
      onSome: (push) => [{ ...push, headers: push.headers.map(([key, value]) => [key, value]) }],
    }),
  );
};

/** The device's pulls ask for pages of `pageRows`, as a device built with that page size would. */
const smallPages = (connected: Ports.Connected): Ports.Connected => ({
  ...connected,
  protocol: {
    ...connected.protocol,
    send: (clientId, message) =>
      connected.protocol.send(
        clientId,
        message._tag === "Request" &&
          message.tag === "Sync.pull" &&
          Predicate.isObject(message.payload)
          ? { ...message, payload: { ...message.payload, limit: pageRows } }
          : message,
      ),
  },
});

/**
 * `observe` sees every frame as it reaches the other end, and `closed` each connection's close
 * code once both ends closed.
 */
export const make = Effect.fnUntraced(function* (
  serve: Serve,
  observe: (frame: Frame) => Effect.Effect<void>,
  closed: (device: string, code: number) => Effect.Effect<void> = () => Effect.void,
) {
  const scope = yield* Effect.scope;
  const open = new Map<string, Set<Link>>();

  const opened = (device: string) => {
    const links = open.get(device) ?? new Set<Link>();
    open.set(device, links);

    return links;
  };

  /** The link of one connection and the server's handling of it, which outlive the device's end. */
  const accept = (device: Device, ready: Deferred.Deferred<Link>) =>
    Effect.scoped(
      Effect.gen(function* () {
        const link = yield* Link.make((direction, data) =>
          observe({ device: device.id, direction, data }),
        );

        const links = opened(device.id);

        links.add(link);
        yield* Effect.addFinalizer(() => Effect.sync(() => links.delete(link)));
        yield* Deferred.succeed(ready, link);
        yield* serve(device.session, link.server);
        yield* closed(device.id, yield* link.closed);
      }),
    ).pipe(Effect.forkIn(scope));

  return {
    /** A device's transport, before faults. */
    transport: (device: Device): Ports.Transport["Service"] => ({
      connect: Effect.fn("Network.connect")(function* () {
        const ready = yield* Deferred.make<Link>();

        yield* accept(device, ready);
        const link = yield* Deferred.await(ready);

        return smallPages(yield* WebSocketTransport.fromSocket(link.device));
      }),
    }),

    /**
     * Sends `request`, which the device sent before, again on a connection of its own, as a copy
     * that arrives late, and waits for its answer, which goes nowhere.
     */
    replay: (device: Device, request: RpcMessage.RequestEncoded) =>
      Effect.scoped(
        Effect.gen(function* () {
          const ready = yield* Deferred.make<Link>();
          yield* accept(device, ready);
          const side = yield* WebSocketTransport.fromSocket((yield* Deferred.await(ready)).device);
          const answered = yield* Deferred.make<void>();

          yield* Effect.forkScoped(
            side.protocol.run(0, (message) =>
              message._tag === "Exit" && message.requestId === String(request.id)
                ? Deferred.succeed(answered, undefined)
                : Effect.void,
            ),
          );

          yield* side.protocol.send(0, request);
          yield* Effect.raceFirst(Deferred.await(answered), side.closed);
        }),
      ).pipe(Effect.ignore),

    /** Drops every open connection of a device at once, as when its network goes away. */
    sever: (device: string) =>
      Effect.forEach([...opened(device)], (link) => link.sever, { concurrency: 1, discard: true }),

    /** How many connections of a device are open. */
    connections: (device: string) => Effect.sync(() => opened(device).size),
  };
});

export type Network = Effect.Success<ReturnType<typeof make>>;

/**
 * Runs an RPC group's handlers on one socket until it closes, through Effect's socket server
 * protocol, the framing the WebSocket route uses too. The harness's own tests serve stubs with it.
 */
export const serveSocket = Effect.fnUntraced(function* <Rpcs extends Rpc.Any>(
  group: RpcGroup.RpcGroup<Rpcs>,
  socket: Socket.Socket,
) {
  const { protocol, ended } = yield* Connections.socketProtocol(socket);

  yield* RpcServer.make(group, { disableFatalDefects: true }).pipe(
    Effect.provideService(RpcServer.Protocol, protocol),
    Effect.forkScoped,
  );
  yield* Deferred.await(ended);
});
