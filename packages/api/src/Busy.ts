import * as RpcMiddleware from "effect/rpc/RpcMiddleware";
import * as Schema from "effect/Schema";

// What a busy server answers in place of a call it gave up on.

export * as Busy from "./Busy.ts";

/**
 * The call waited too long for a lock in the database, such as one held by a write whose commit
 * hangs on a slow disk. Its transaction rolled back, so the same call may go again.
 */
export class TryAgain extends Schema.TaggedError<TryAgain, { readonly brand: unique symbol }>()(
  "Busy.TryAgain",
  {},
) {}

/**
 * Lets a call answer `TryAgain`. An app from before it reads the answer as a defect, as it read
 * the server's own until then.
 */
export class Answer extends RpcMiddleware.Service<Answer>()("@stu/api/Busy/Answer", {
  error: TryAgain,
}) {}
