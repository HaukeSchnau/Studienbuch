import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { PendingStep } from "./PendingStep.ts";
import { StepDatabase } from "./StepDatabase.ts";

/** A phone keeps each waiting step in a database of its own, which goes with the app. */
export const layer = Layer.effect(PendingStep.Store)(
  Effect.gen(function* () {
    const stores = {
      "sign-up": yield* StepDatabase.make("sign-up"),
      address: yield* StepDatabase.make("address"),
    };

    return {
      get: (step) => stores[step].get,
      set: (step, text) => stores[step].set(text),
      remove: (step) => stores[step].remove,
    };
  }),
);
