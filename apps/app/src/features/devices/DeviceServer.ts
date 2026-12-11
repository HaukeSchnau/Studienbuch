import { Devices } from "@stu/api/Devices";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as RpcClient from "effect/rpc/RpcClient";
import * as Schema from "effect/Schema";

import { Deadline } from "../../infra/api/Deadline.ts";

// The `Devices` RPC group as the signed-in account. Every call needs the server, so each can fail
// with `Unreachable`. `layer` calls it over the RPC protocol; tests answer from memory.

export * as DeviceServer from "./DeviceServer.ts";

/** The server didn't answer: the device is offline, the server is down, or it didn't answer in time. */
export class Unreachable extends Schema.TaggedError<
  Unreachable,
  { readonly brand: unique symbol }
>()("DeviceServer.Unreachable", {}) {}

export class Service extends Context.Service<
  Service,
  {
    readonly list: Effect.Effect<ReadonlyArray<Devices.Device>, Unreachable | Devices.SignedOut>;
    readonly remove: (
      id: string,
    ) => Effect.Effect<
      void,
      Unreachable | Devices.SignedOut | Devices.NotFresh | Devices.NotFound | Devices.DemoAccount
    >;
  }
>()("@stu/app/features/devices/DeviceServer/Service") {}

const unreachable = { RpcClientError: () => Effect.fail(Unreachable.make()) };

/** No answer within `Deadline.answerWithin` counts as none, so the screen never waits forever. */
const inTime = Deadline.within(() => Unreachable.make());

/** `Service` over the RPC protocol, which carries the session's token. */
export const layer = Layer.effect(Service)(
  Effect.gen(function* () {
    const client = yield* RpcClient.make(Devices.Rpcs);

    return Service.of({
      list: client["Devices.list"]().pipe(Effect.catchTags({ ...unreachable }), inTime),
      remove: (id) =>
        client["Devices.remove"]({ id }).pipe(Effect.catchTags({ ...unreachable }), inTime),
    });
  }),
);
