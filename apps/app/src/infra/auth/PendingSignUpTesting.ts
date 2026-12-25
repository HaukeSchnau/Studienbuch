import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";

import { PendingSignUp } from "./PendingSignUp.ts";

export * as PendingSignUpTesting from "./PendingSignUpTesting.ts";

/** `PendingSignUp.Store` in memory. A test that restarts the app builds it once for all its runs. */
export const layer = Layer.effect(PendingSignUp.Store)(
  Effect.gen(function* () {
    const kept = yield* Ref.make(Option.none<string>());

    return {
      get: Ref.get(kept),
      set: (text) => Ref.set(kept, Option.some(text)),
      remove: Ref.set(kept, Option.none()),
    };
  }),
);
