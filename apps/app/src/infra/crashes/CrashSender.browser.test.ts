import { describe, expect, it } from "@effect/vitest";
import { Api } from "@stu/api";
import { Crash } from "@stu/api/Crash";
import { System } from "@stu/api/System";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Ref from "effect/Ref";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { CrashReports } from "./CrashReports.ts";
import { CrashSender } from "./CrashSender.ts";
import { CrashServerTesting } from "./CrashServerTesting.ts";

/** What fetch does without a network. */
const offline: CrashServerTesting.Server = () =>
  // oxlint-disable-next-line schnau/no-throwing-errors -- fetch rejects, and the client has to read that
  Promise.reject(new TypeError("Failed to fetch"));

describe("CrashSender", () => {
  it.effect("settles what a server answers, also one without the RPC, and keeps the rest", () =>
    Effect.gen(function* () {
      const outcome = (server: CrashServerTesting.Server) =>
        Effect.provide(CrashSender.deliver({ reports: [] }), CrashServerTesting.connected(server));

      const older = CrashServerTesting.serve(
        RpcServer.layerHttp({ group: System.Rpcs, path: Api.path, protocol: "http" }).pipe(
          Layer.provide([
            System.Rpcs.toLayer({ "System.info": () => Effect.die("not asked") }),
            Api.serialization,
          ]),
        ),
      );

      const limited = CrashServerTesting.answering(() => Effect.fail(Crash.RateLimited.make({})));

      expect({
        taken: yield* outcome(CrashServerTesting.answering(() => Effect.void)),
        limited: yield* outcome(limited),
        older: yield* outcome(older),
        offline: yield* outcome(offline),
        proxy: yield* outcome(() => Promise.resolve(new Response("Bad Gateway", { status: 502 }))),
        tooLarge: yield* outcome(() => Promise.resolve(new Response(null, { status: 413 }))),
      }).toEqual({
        taken: "answered",
        limited: "later",
        older: "answered",
        offline: "unreached",
        proxy: "later",
        tooLarge: "later",
      });
    }),
  );

  it.effect("waits 10 to 60 seconds after the launch and each return of the network", () =>
    Effect.gen(function* () {
      const states = yield* Queue.unbounded<Ports.LifecycleState>();
      const sends = yield* Ref.make(0);

      const reports: CrashReports.CrashReports = {
        ...CrashReports.device,
        send: () => Ref.update(sends, (count) => count + 1),
      };

      yield* CrashSender.run(reports).pipe(
        Effect.provide(
          Layer.merge(
            CrashServerTesting.connected(offline),
            Layer.succeed(Ports.Lifecycle)({ changes: Stream.fromQueue(states) }),
          ),
        ),
        Effect.forkScoped({ startImmediately: true }),
      );

      const after = Effect.fnUntraced(function* (state: Ports.LifecycleState) {
        yield* Queue.offer(states, state);
        yield* TestClock.adjust("9 seconds");
        const early = yield* Ref.get(sends);

        yield* TestClock.adjust("51 seconds");

        return [early, yield* Ref.get(sends)];
      });

      expect({
        launch: yield* after({ foreground: true, online: true }),
        background: yield* after({ foreground: false, online: true }),
        offline: yield* after({ foreground: true, online: false }),
        back: yield* after({ foreground: true, online: true }),
      }).toEqual({ launch: [0, 1], background: [1, 1], offline: [1, 1], back: [1, 2] });

      // The network goes and returns while the app waits, which starts the wait over.
      const flicker = Effect.forEach(
        [false, true, false, true],
        (online) =>
          Effect.andThen(
            Queue.offer(states, { foreground: true, online }),
            TestClock.adjust("9 seconds"),
          ),
        { concurrency: 1 },
      );

      yield* flicker;
      const flickering = yield* Ref.get(sends);
      yield* TestClock.adjust("51 seconds");

      expect([flickering, yield* Ref.get(sends)]).toEqual([2, 3]);
    }),
  );
});
