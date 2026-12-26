import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";

import { Device } from "../device/Device.ts";
import { PendingStep } from "./PendingStep.ts";

/**
 * A browser keeps a waiting step in the tab's sessionStorage: a reload finds it, another tab and a
 * closed one don't, which also suits a sign-up on a public computer.
 */
export const layer = Layer.effect(PendingStep.Store)(
  Effect.map(Device.Service, (device) => {
    const key = (step: PendingStep.Name) => `studienbuch:${device.name}:${step}`;

    const attempt = <A>(run: () => A) =>
      Effect.try({ try: run, catch: (cause) => PendingStep.Unavailable.make({ cause }) });

    return {
      get: (step) => attempt(() => Option.fromNullishOr(sessionStorage.getItem(key(step)))),
      set: (step, text) => attempt(() => sessionStorage.setItem(key(step), text)),
      remove: (step) => attempt(() => sessionStorage.removeItem(key(step))),
    };
  }),
);
