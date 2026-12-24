import { Crash } from "@stu/api/Crash";
import { Textless } from "@stu/sync";
import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Layer from "effect/Layer";
import * as Random from "effect/Random";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Stream from "effect/Stream";

import { ApiProtocol } from "../api/ApiProtocol.ts";
import { Deadline } from "../api/Deadline.ts";
import { AppLifecycle } from "../lifecycle/AppLifecycle.ts";
import { CrashReports } from "./CrashReports.ts";

// Sends the waiting reports to the server, without the account's token (ADR 0052). `index.ts`
// starts it beside React, so it also sends for an app that shows nothing.

export * as CrashSender from "./CrashSender.ts";

/**
 * Asks the server to take a payload, and answers what came of it. The request names neither the
 * page it came from, whose address holds ids, nor anything the browser stored for the site, and no
 * trace that would tie this run's sends together.
 */
export const deliver = Effect.fn("CrashSender.deliver")(
  function* (payload: Crash.Payload) {
    const client = yield* RpcClient.make(Crash.Rpcs, { disableTracing: true });

    return yield* client["Crash.report"](payload).pipe(
      Effect.as<CrashReports.Outcome>("answered"),
      Effect.catchTags({
        "Crash.RateLimited": () => Effect.succeed<CrashReports.Outcome>("later"),
        // Anything but a failed connection means that something answered, such as a proxy.
        RpcClientError: ({ reason }) =>
          Effect.succeed<CrashReports.Outcome>(
            reason._tag === "HttpError" && reason.kind === "TransportError" ? "unreached" : "later",
          ),
      }),
      // How the server answers reports it can't read, and a server that has no such RPC.
      Effect.catchDefect(() => Effect.succeed<CrashReports.Outcome>("answered")),
      Effect.timeoutOrElse({
        duration: Deadline.answerWithin,
        orElse: () => Effect.succeed<CrashReports.Outcome>("later"),
      }),
    );
  },
  Effect.scoped,
  Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  Effect.provideService(FetchHttpClient.RequestInit, {
    credentials: "omit",
    referrerPolicy: "no-referrer",
  }),
);

/**
 * Sends `reports` at the launch and each time the network returns, 10 to 60 seconds later: the app
 * makes its signed-in calls at once, and a report among them would point at their account. So a
 * network that goes meanwhile ends the wait, and its return starts another.
 */
export const run = Effect.fn("CrashSender.run")(function* (reports: CrashReports.CrashReports) {
  const lifecycle = yield* Ports.Lifecycle;

  yield* lifecycle.changes.pipe(
    Stream.map((state) => state.online),
    Stream.changes,
    Stream.switchMap((online) =>
      online
        ? Stream.fromEffect(
            Effect.flatMap(Random.nextIntBetween(10_000, 60_000), (delay) => Effect.sleep(delay)),
          )
        : Stream.empty,
    ),
    Stream.runForEach(() => reports.send(deliver)),
  );
});

/** Starts sending this device's reports, for as long as the app runs. */
export const start = () => {
  Effect.runFork(
    run(CrashReports.device).pipe(
      Effect.provide(
        Layer.mergeAll(AppLifecycle.layer, ApiProtocol.layer).pipe(
          Layer.provideMerge(Textless.loggers),
        ),
      ),
      // A build without a server has nowhere to send.
      Effect.catchTags({ "ServerOrigin.NoServer": () => Effect.void }),
    ),
  );
};
