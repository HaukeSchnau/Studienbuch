import { assert, it } from "@effect/vitest";
import { Api } from "@stu/api";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as RpcClient from "effect/rpc/RpcClient";
import * as TestClock from "effect/testing/TestClock";

import { Deadline } from "../../infra/api/Deadline.ts";
import { KeyServer } from "./KeyServer.ts";

/** A server that takes the request and stays silent, or answers and stops in the middle of the body. */
const answering = (answer: "silence" | "stalled body") =>
  KeyServer.layer.pipe(
    Layer.provide(RpcClient.layerProtocolHttp({ url: `https://one.example${Api.path}` })),
    Layer.provide([
      Api.serialization,
      Layer.succeed(HttpClient.HttpClient)(
        HttpClient.make((request) =>
          answer === "silence"
            ? Effect.never
            : Effect.succeed(
                HttpClientResponse.fromWeb(request, new Response(new ReadableStream())),
              ),
        ),
      ),
    ]),
  );

const stateFrom = (answer: "silence" | "stalled body") =>
  Effect.flatMap(KeyServer.Service, (server) => server.state).pipe(
    Effect.flip,
    Effect.map((error) => (error._tag === "KeyServer.Unreachable" ? error.why : error._tag)),
    Effect.provide(answering(answer)),
  );

// A key call that never ends would hold "Ich habe ihn aufgeschrieben" for good. A late one counts
// as a busy server, which every key step already handles.
it.effect("gives up on a key answer that doesn't come in time", () =>
  Effect.gen(function* () {
    const silent = yield* Effect.forkChild(stateFrom("silence"));
    const stalled = yield* Effect.forkChild(stateFrom("stalled body"));

    yield* TestClock.adjust(Deadline.answerWithin);

    assert.deepStrictEqual(
      [yield* Fiber.join(silent), yield* Fiber.join(stalled)],
      ["busy", "busy"],
    );
  }),
);

const text = new TextDecoder();

/** What the server sends for a call: its answer to try again, a failure of its own, or no keys yet. */
const answers = {
  busy: (id: string) =>
    `{"_tag":"Exit","requestId":${id},"exit":{"_tag":"Failure","cause":[{"_tag":"Fail","error":{"_tag":"Busy.TryAgain"}}]}}`,
  defect: () => `{"_tag":"Defect","defect":{"name":"Error","message":"broken"}}`,
  state: (id: string) =>
    `{"_tag":"Exit","requestId":${id},"exit":{"_tag":"Success","value":{"records":[],"wrappers":[],"renewal":false,"droppedCard":false,"staged":[]}}}`,
};

/** `Keys.state` from a server that gives `turns` one after the other, the last one from then on. */
const stateAfter = Effect.fnUntraced(function* (
  ...turns: readonly [keyof typeof answers, ...ReadonlyArray<keyof typeof answers>]
) {
  const calls = yield* Ref.make(0);

  const http = HttpClient.make((request) =>
    Effect.map(
      Ref.getAndUpdate(calls, (count) => count + 1),
      (count) => {
        const sent = request.body._tag === "Uint8Array" ? text.decode(request.body.body) : "";
        const id = /"id":(?<id>"?\d+"?)/u.exec(sent)?.groups?.id ?? "0";
        const turn = turns[Math.min(count, turns.length - 1)] ?? turns[0];

        return HttpClientResponse.fromWeb(request, new Response(`${answers[turn](id)}\n`));
      },
    ),
  );

  const asking = yield* Effect.flatMap(KeyServer.Service, (server) => server.state).pipe(
    Effect.match({
      onSuccess: () => "answered",
      onFailure: (error) => (error._tag === "KeyServer.Unreachable" ? error.why : error._tag),
    }),
    Effect.provide(
      KeyServer.layer.pipe(
        Layer.provide(RpcClient.layerProtocolHttp({ url: `https://one.example${Api.path}` })),
        Layer.provide([Api.serialization, Layer.succeed(HttpClient.HttpClient)(http)]),
      ),
    ),
    Effect.forkChild,
  );

  yield* TestClock.adjust("1 minute");

  return [yield* Fiber.join(asking), yield* Ref.get(calls)] as const;
});

it.effect("asks a busy server again until it answers, and says why once it gives up", () =>
  Effect.gen(function* () {
    const [once, two] = yield* stateAfter("busy", "busy", "state");
    const [gaveUp, tries] = yield* stateAfter("busy");
    const [broken, one] = yield* stateAfter("defect", "state");

    assert.deepStrictEqual(
      { once, two, gaveUp, broken, one },
      // A failure the server can't explain may come every time, so the student decides.
      { once: "answered", two: 3, gaveUp: "busy", broken: "server-error", one: 1 },
    );
    assert.isAtLeast(tries, 5);
    assert.isAtMost(tries, 11);
  }),
);
