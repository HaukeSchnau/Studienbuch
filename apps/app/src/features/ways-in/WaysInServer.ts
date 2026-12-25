import type { Devices } from "@stu/api/Devices";
import type { Keys } from "@stu/api/Keys";
import { WaysIn } from "@stu/api/WaysIn";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";

import { ServerCall } from "../../infra/api/ServerCall.ts";

// The `WaysIn` RPC group as the signed-in account. Every call needs the server, so each can fail
// with `Unreachable`. `layer` calls it over the RPC protocol; tests answer from memory.

export * as WaysInServer from "./WaysInServer.ts";

/** The call got no answer, and `why`: the device is offline, or the server is busy or failed. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()("WaysInServer.Unreachable", { why: ServerCall.Why }) {}

/** The ways in a removal names. */
export interface Removal {
  readonly sessions: ReadonlyArray<string>;
  readonly passkeys: ReadonlyArray<string>;
  /** Every Notfallkarte. */
  readonly card: boolean;
  /** Only the ones the student hasn't confirmed. */
  readonly unconfirmed?: boolean;
}

export type RemoveError =
  | Unreachable
  | Keys.SignedOut
  | Keys.NotFresh
  | Keys.Invalid
  | Keys.Stale
  | Devices.DemoAccount
  | WaysIn.Gone
  | WaysIn.LastWayIn;

export class Service extends Context.Service<
  Service,
  {
    readonly list: Effect.Effect<WaysIn.List, Unreachable | Keys.SignedOut>;
    /** Removes devices and leaves the renewal due for a device that holds the key. */
    readonly remove: (removal: Removal) => Effect.Effect<void, RemoveError>;
    /**
     * Removes ways in, or none, with the renewal `rotation` in the same call, and answers it as the
     * server keeps it (`WaysIn.removeKept`).
     */
    readonly removeRenewing: (
      removal: Removal,
      rotation: Keys.Rotation,
    ) => Effect.Effect<Keys.Kept, RemoveError>;
  }
>()("@stu/app/features/ways-in/WaysInServer/Service") {}

const unanswered = (why: ServerCall.Why) => Unreachable.make({ why });

/** `Service` over the RPC protocol, which carries the session's token. */
export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const client = yield* RpcClient.make(WaysIn.Rpcs);

    return Service.of({
      list: client["WaysIn.list"]().pipe(ServerCall.patiently(unanswered)),
      remove: (removal) => client["WaysIn.remove"](removal).pipe(ServerCall.once(unanswered)),
      removeRenewing: (removal, rotation) =>
        client["WaysIn.removeKept"]({ ...removal, rotation }).pipe(
          ServerCall.once(unanswered),
          Effect.filterOrElse(Predicate.isNotNull, () =>
            Effect.die("A removal that renews answers its renewal"),
          ),
        ),
    });
  }),
);
