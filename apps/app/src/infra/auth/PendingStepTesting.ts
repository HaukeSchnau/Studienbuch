import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import { PendingStep } from "./PendingStep.ts";

export * as PendingStepTesting from "./PendingStepTesting.ts";

/** `PendingStep.Store` in memory. A test that restarts the app builds it once for all its runs. */
export const layer = Layer.effect(PendingStep.Store)(
  Effect.gen(function* () {
    const kept = {
      "sign-up": yield* Ref.make(Option.none<string>()),
      address: yield* Ref.make(Option.none<string>()),
    };

    return {
      get: (step) => Ref.get(kept[step]),
      set: (step, text) => Ref.set(kept[step], Option.some(text)),
      remove: (step) => Ref.set(kept[step], Option.none()),
    };
  }),
);
