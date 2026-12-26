import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";
import { Busy } from "./Busy.ts";

// Whether an account may put photos on its homework. The photos themselves travel beside the RPCs
// (`Connection.blobPath` in `@stu/sync`).

export * as Photos from "./Photos.ts";

/** The request carries no valid session. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "Photos.SignedOut",
  {},
) {}

export const Rpcs = RpcGroup.make(
  /**
   * Whether the server takes new photos from the account. It says nothing about photos that exist:
   * those download either way.
   */
  Rpc.make("Photos.mine", {
    success: Schema.Struct({ open: Schema.Boolean }),
    error: SignedOut,
  }),
).middleware(Busy.Answer);
