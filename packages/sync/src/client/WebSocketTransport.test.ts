import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import { Connection } from "../protocol/Connection.ts";
import { Protocol } from "../protocol/Protocol.ts";
import { Ports } from "./Ports.ts";
import { Devices } from "./fixture/Devices.ts";
import { Supervisor } from "./Supervisor.ts";
import { WebSocketTransport } from "./WebSocketTransport.ts";

interface FakeWebSocket extends Socket.WebSocketLike {
  readonly url: string;
  readonly sent: Array<string | Uint8Array>;
  /** The server closes the connection with `code`. */
  readonly closeFromServer: (code: number) => void;
}

/** A WebSocket that is open at once, records what it sends and never answers. */
const fakeWebSocket = (url: string): FakeWebSocket => {
  const listeners = new Map<string, Set<(event: Socket.WebSocketEvent) => void>>();
  let readyState = 1;

  const dispatch = (type: string, event: Socket.WebSocketEvent) => {
    for (const listener of listeners.get(type) ?? []) listener(event);
  };

  return {
    url,
    sent: [],
    get readyState() {
      return readyState;
    },
    addEventListener: (type, listener) => {
      const forType = listeners.get(type) ?? new Set();
      forType.add(listener);
      listeners.set(type, forType);
    },
    removeEventListener: (type, listener) => {
      listeners.get(type)?.delete(listener);
    },
    send(data) {
      this.sent.push(data);
    },
    close: () => {
      readyState = 3;
    },
    closeFromServer: (code) => {
      readyState = 3;
      dispatch("close", { code });
    },
  };
};

const sockets = () => {
  const opened: Array<FakeWebSocket> = [];

  const constructor = (url: string) => {
    const socket = fakeWebSocket(url);
    opened.push(socket);

    return socket;
  };

  return { opened, constructor };
};

const pull: Protocol.PullRequest = {
  clientId: "client-1",
  syncEpoch: null,
  contract: { protocol: 1, schema: 1, hash: "test" },
  cursors: [],
  settledMutationId: 0,
  limit: 10,
};

const connectTo = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const connected = yield* WebSocketTransport.fromSocket(socket, Devices.noBlobs);

  const client = yield* RpcClient.make(Protocol.Rpcs).pipe(
    Effect.provideService(RpcClient.Protocol, connected.protocol),
  );

  return { connected, client };
});

describe("WebSocketTransport.fromSocket", () => {
  it.effect("a close code ends the connection and the call in flight, and nothing redials", () =>
    Effect.gen(function* () {
      const { opened, constructor } = sockets();

      const socket = yield* Socket.makeWebSocket("ws://server/api/sync?ticket=t").pipe(
        Effect.provideService(Socket.WebSocketConstructor, constructor),
      );

      const { connected, client } = yield* connectTo(socket);
      const call = yield* client["Sync.pull"](pull).pipe(Effect.exit, Effect.forkScoped);
      yield* TestClock.adjust(0);

      expect(opened).toHaveLength(1);
      expect(opened[0]?.sent).toHaveLength(1);

      opened[0]?.closeFromServer(Connection.CloseCode.deviceRevoked);

      expect(yield* connected.closed).toBe(Connection.CloseCode.deviceRevoked);
      expect(Exit.isFailure(yield* Fiber.join(call))).toBe(true);

      yield* TestClock.adjust("1 minute");
      expect(opened).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("a silent server ends the connection as 1006", () =>
    Effect.gen(function* () {
      const { opened, constructor } = sockets();

      const socket = yield* Socket.makeWebSocket("ws://server/api/sync?ticket=t").pipe(
        Effect.provideService(Socket.WebSocketConstructor, constructor),
      );

      const { connected } = yield* connectTo(socket);
      yield* TestClock.adjust("16 seconds");

      expect(yield* connected.closed).toBe(WebSocketTransport.abnormalClosure);
      expect(opened).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});

describe("Supervisor.overRpc", () => {
  it.effect("each connection numbers its requests from 0", () =>
    Effect.gen(function* () {
      const { opened, constructor } = sockets();

      for (let connection = 0; connection < 2; connection++) {
        const socket = yield* Socket.makeWebSocket("ws://server/api/sync?ticket=t").pipe(
          Effect.provideService(Socket.WebSocketConstructor, constructor),
        );

        const connected = yield* WebSocketTransport.fromSocket(socket, Devices.noBlobs);
        const { remote } = yield* Supervisor.overRpc(connected, pull.contract);
        yield* remote.pull(pull).pipe(Effect.exit, Effect.forkScoped);
        yield* TestClock.adjust(0);
      }

      expect(opened.map((socket) => String(socket.sent[0]))).toEqual([
        expect.stringContaining('"id":0,'),
        expect.stringContaining('"id":0,'),
      ]);
    }).pipe(Effect.scoped),
  );
});

describe("WebSocketTransport.layer", () => {
  const transport = (status: number, body: string) => {
    const { opened, constructor } = sockets();
    const authorizations: Array<string | undefined> = [];

    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        authorizations.push(request.headers.authorization);

        return HttpClientResponse.fromWeb(
          request,
          new Response(body, { status, headers: { "content-type": "application/json" } }),
        );
      }),
    );

    const layer = WebSocketTransport.layer.pipe(
      Layer.provide(
        Layer.mergeAll(
          Layer.succeed(Ports.Server, { origin: new URL("https://beta.example") }),
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.succeed(Socket.WebSocketConstructor, constructor),
        ),
      ),
    );

    return { layer, opened, authorizations };
  };

  it.effect("a ticket opens the socket at its URL, with the bearer token it connects as", () =>
    Effect.gen(function* () {
      const { layer, opened, authorizations } = transport(200, '{"ticket":"t-1"}');

      yield* Effect.flatMap(Ports.Transport, (each) => each.connect(Redacted.make("token-1"))).pipe(
        Effect.provide(layer),
      );
      yield* TestClock.adjust(0);

      expect(authorizations).toEqual(["Bearer token-1"]);
      expect(opened.map((socket) => socket.url)).toEqual([
        "wss://beta.example/api/sync?ticket=t-1",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("a ticket route that doesn't answer is unreachable after the timeout", () =>
    Effect.gen(function* () {
      const silent = HttpClient.make(() => Effect.never);

      const layer = WebSocketTransport.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Layer.succeed(Ports.Server, { origin: new URL("https://beta.example") }),
            Layer.succeed(HttpClient.HttpClient, silent),
            Layer.succeed(Socket.WebSocketConstructor, sockets().constructor),
          ),
        ),
      );

      const attempt = yield* Effect.flatMap(Ports.Transport, (each) =>
        each.connect(Redacted.make("token-1")),
      ).pipe(
        Effect.provide(layer),
        Effect.match({ onFailure: (error) => error.reason, onSuccess: () => "connected" }),
        Effect.forkScoped,
      );

      yield* TestClock.adjust(WebSocketTransport.ticketTimeout);
      expect(yield* Fiber.join(attempt)).toBe("unreachable");
    }).pipe(Effect.scoped),
  );

  it.effect("a 401 from the ticket route ends the session, any other failure is unreachable", () =>
    Effect.gen(function* () {
      const reason = (status: number) =>
        Effect.flatMap(Ports.Transport, (each) => each.connect(Redacted.make("token-1"))).pipe(
          Effect.provide(transport(status, "{}").layer),
          Effect.match({ onFailure: (error) => error.reason, onSuccess: () => "connected" }),
          Effect.scoped,
        );

      expect(yield* reason(401)).toBe("session-ended");
      expect(yield* reason(503)).toBe("unreachable");
    }),
  );
});

describe("The blob routes", () => {
  /** `WebSocketTransport.blobs` against a server that answers every request with `status`. */
  const answering = (status: number, body: Uint8Array | null = null) => {
    const seen: Array<string> = [];

    const http = HttpClient.make((request, url) =>
      Effect.sync(() => {
        const sent = request.body._tag === "Uint8Array" ? request.body.body.length : 0;
        const bearer = request.headers["authorization"] ?? "";
        seen.push(`${request.method} ${url.href} ${bearer} ${sent}`);

        return HttpClientResponse.fromWeb(
          request,
          new Response(body === null ? null : Uint8Array.from(body), { status }),
        );
      }),
    );

    const origin = new URL("https://beta.example.test/app/");

    return { seen, blobs: WebSocketTransport.blobs(http, origin, Redacted.make("token")) };
  };

  const from = { space: "nb-lena", at: DateTime.makeUnsafe("2026-12-24T07:45:00Z") };

  const reason = <A>(transfer: Effect.Effect<A, Ports.TransferFailed>) =>
    Effect.match(transfer, { onSuccess: () => "done", onFailure: (error) => error.reason });

  it.effect("send the bytes and the token to the hash's own path", () =>
    Effect.gen(function* () {
      const { seen, blobs } = answering(204);
      yield* blobs.upload("ab12", new Uint8Array(7), from);

      expect(seen).toEqual([
        "PUT https://beta.example.test/api/blobs/ab12?space=nb-lena&at=2026-12-24T07%3A45%3A00.000Z Bearer token 7",
      ]);
    }),
  );

  // Only these three are final. Taking another answer for them would drop the student's photo.
  it.effect(
    "tell a full quota, an account without photos and a space that ended from every other failure",
    () =>
      Effect.gen(function* () {
        const uploads = yield* Effect.forEach(
          [204, 507, 423, 403, 200, 400, 401, 404, 408, 413, 500, 503],
          (status) => reason(answering(status).blobs.upload("ab12", new Uint8Array(1), from)),
          { concurrency: 1 },
        );

        expect(uploads).toEqual([
          "done",
          "quota-full",
          "not-allowed",
          "not-member",
          ...Array(8).fill("unreachable"),
        ]);
      }),
  );

  it.effect("tell a photo that is gone from a server that doesn't answer", () =>
    Effect.gen(function* () {
      const here = yield* answering(200, Uint8Array.of(1, 2)).blobs.download("ab12");
      const gone = yield* answering(404).blobs.download("ab12");

      expect([here, gone]).toEqual([Option.some(Uint8Array.of(1, 2)), Option.none()]);
      expect(yield* reason(answering(503).blobs.download("ab12"))).toBe("unreachable");
    }),
  );
});
