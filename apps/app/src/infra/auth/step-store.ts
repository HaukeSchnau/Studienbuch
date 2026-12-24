import { Ports } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Device } from "../device/Device.ts";
import { Names } from "../device/Names.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { PendingStep } from "./PendingStep.ts";

/** A phone keeps a waiting step in its keychain, in the device's entries on this server. */
export const layer = Layer.effect(PendingStep.Store)(
  Effect.gen(function* () {
    const keychain = yield* Keychain.Store;
    const device = yield* Device.Service;
    const server = yield* Ports.Server;
    const entry = (step: PendingStep.Name) => `${step}.${Names.device(server.origin, device.name)}`;

    const unavailable = (cause: Keychain.Unavailable) => PendingStep.Unavailable.make({ cause });

    return {
      get: (step) => keychain.get(entry(step)).pipe(Effect.mapError(unavailable)),
      set: (step, text) => keychain.set(entry(step), text).pipe(Effect.mapError(unavailable)),
      remove: (step) => keychain.remove(entry(step)).pipe(Effect.mapError(unavailable)),
    };
  }),
);
