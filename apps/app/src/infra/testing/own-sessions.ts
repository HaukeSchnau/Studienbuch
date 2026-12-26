import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ServerOrigin } from "../api/ServerOrigin.ts";
import { Device } from "../device/Device.ts";
import { VirtualDevice } from "../device/VirtualDevice.ts";
import { DeviceSessions } from "../keychain/DeviceSessions.ts";
import { layer as keychain } from "../keychain/platform.ts";

/** The accounts signed in on the tab's own device, without starting that device. */
export const ownSessions = Effect.flatMap(DeviceSessions.Service, (each) => each.all).pipe(
  Effect.map((all) => all.map(({ accountId }) => `session of ${accountId}`)),
  Effect.provide(
    DeviceSessions.layer.pipe(
      Layer.provide([ServerOrigin.layer, keychain, Device.layer({ name: VirtualDevice.current })]),
    ),
  ),
);
