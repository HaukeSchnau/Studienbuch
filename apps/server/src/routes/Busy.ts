/**
 * Answers `Busy.TryAgain` for a call that gave up waiting in the database. A handler turns every
 * `SqlError` into a defect, and so does the session check before it, so this reads both.
 */
import { Busy as Api } from "@stu/api/Busy";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlError from "effect/sql/SqlError";
import { Auth } from "../auth/Auth.ts";

export * as Busy from "./Busy.ts";

// Each of them rolls its transaction back. A lost connection doesn't belong here, as it may have
// lost the answer to a commit.
const rolledBack: ReadonlySet<string> = new Set([
  "LockTimeoutError",
  "StatementTimeoutError",
  "DeadlockError",
]);

const isTimedOut = Schema.is(Auth.SessionCheckTimedOut);

// The pool had no connection free in time, so nothing ran (`acquireTimedOut` in Effect's `PgPool`).
const noConnection = "acquireConnection";

/** Why the call gave up, or none for any other failure. */
const reasonOf = <E>(cause: Cause.Cause<E>) => {
  const errors = cause.reasons.flatMap((reason) =>
    Cause.isFailReason(reason) ? [reason.error] : Cause.isDieReason(reason) ? [reason.defect] : [],
  );

  const waited = errors.find(
    (error) =>
      SqlError.isSqlError(error) &&
      (rolledBack.has(error.reason._tag) || error.reason.operation === noConnection),
  );

  return SqlError.isSqlError(waited)
    ? Option.some(waited.reason._tag)
    : Option.map(Option.fromNullishOr(errors.find(isTimedOut)), ({ _tag }) => _tag);
};

export const layer = Layer.succeed(Api.Answer)((call, { rpc }) =>
  Effect.catchCause(call, (cause) =>
    Option.match(reasonOf(cause), {
      onNone: () => Effect.failCause(cause),
      onSome: (reason) =>
        Effect.logWarning("A call gave up waiting for the database").pipe(
          Effect.annotateLogs({ call: rpc._tag, reason }),
          Effect.andThen(Effect.fail(Api.TryAgain.make())),
        ),
    }),
  ),
);
