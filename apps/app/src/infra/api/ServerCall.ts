import { Busy } from "@stu/api/Busy";
import * as Effect from "effect/Effect";
import * as RpcClientError from "effect/rpc/RpcClientError";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import { Deadline } from "./Deadline.ts";

// How a call to the server that never got its answer ends, for the services over the RPC protocol.

export * as ServerCall from "./ServerCall.ts";

/**
 * Why no answer came: the server can't be reached (`offline`), it has too much to do for the call
 * (`busy`), or it failed (`server-error`).
 */
export const Why = Schema.Literals(["offline", "busy", "server-error"]);

export type Why = typeof Why.Type;

// Growing pauses with some chance in them, so a class that met one jam doesn't come back at once.
// They count from the first answer, and the server takes up to 5 seconds for each, so the student
// waits about 30.
const again = Schedule.min([
  Schedule.exponential("1 second", 1.5),
  Schedule.spaced("5 seconds"),
]).pipe(Schedule.jittered, Schedule.upTo({ duration: "20 seconds" }));

const isBusy = Schema.is(Busy.TryAgain);
const isLost = Schema.is(RpcClientError.RpcClientError);

const reached =
  <None>(none: (why: Why) => None, late: Why) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      Effect.catchIf(isLost, () => Effect.fail(none("offline"))),
      Deadline.within(() => none(late)),
    );

const explained =
  <None>(none: (why: Why) => None) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      Effect.catchIf(isBusy, () => Effect.fail(none("busy"))),
      Effect.catchDefect((defect) =>
        Effect.andThen(
          Effect.logWarning("The server failed a call", defect),
          Effect.fail(none("server-error")),
        ),
      ),
    );

/**
 * Sends a call once, and fails with `none` when no answer came. It says `busy` only when the server
 * said so itself, before it changed anything. After a deadline the call may have gone through.
 */
export const once =
  <None>(none: (why: Why) => None) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(reached(none, "offline"), explained(none));

/**
 * `once`, but a call the busy server gave up on goes again with the same payload, for about 30
 * seconds. Only for calls that change nothing the second time, so one that got no answer in time
 * may go again too, and counts as `busy`.
 */
export const patiently =
  <None>(none: (why: Why) => None) =>
  <A, E, R>(call: Effect.Effect<A, E, R>) =>
    call.pipe(
      reached(none, "busy"),
      Effect.retry({ while: isBusy, schedule: again }),
      explained(none),
    );
