/**
 * The `Crash` RPC group: the app's crash reports, each written as one span (ADR 0053). They leave
 * through `Telemetry` like every other span and go after 7 days with them. Anyone may send one, as
 * a crash can come before a sign-in and a report must not name its account, so a client address
 * has a ceiling, and the payload's schema leaves no field that text fits in.
 */
import { Crash } from "@stu/api/Crash";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Headers from "effect/http/Headers";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Limits } from "../limits/Limits.ts";

export * as CrashReports from "./CrashReports.ts";

const encodeFrames = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Crash.Frame)));

/**
 * Writes `report` as a span, with an attribute per field: `crash.release.revision` for a nested
 * one. The RPC server names the request's own span `Crash.report`.
 */
const write = Effect.fnUntraced(function* ({ release, frames, ...report }: Crash.Report) {
  // A field the app left out arrives as `undefined`, which a span would write as text.
  const attributes = Object.fromEntries(
    [
      ...Object.entries(report).map(([name, value]) => [`crash.${name}`, value]),
      ...Object.entries(release).map(([name, value]) => [`crash.release.${name}`, value]),
      ["crash.frames", yield* Effect.orDie(encodeFrames(frames))],
    ].filter(([, value]) => value !== undefined),
  );

  yield* Effect.withSpan(Effect.void, "Crash.reported", { attributes });
});

export const handlers = Crash.Rpcs.toLayer(
  Effect.sync(() => {
    const counts = Limits.make(Limits.clientWindow);

    return Crash.Rpcs.of({
      "Crash.report": Effect.fn("CrashReports.receive")(function* ({ reports }, { headers }) {
        const now = yield* Clock.currentTimeMillis;
        const forwardedFor = Option.getOrNull(Headers.get(headers, "x-forwarded-for"));

        if (Option.isSome(counts.take(Limits.client(forwardedFor), Limits.perClient, now))) {
          return yield* Crash.RateLimited.make({});
        }

        yield* Effect.forEach(reports, write, { concurrency: 1, discard: true });
      }),
    });
  }),
);
