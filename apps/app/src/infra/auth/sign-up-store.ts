import * as Layer from "effect/Layer";

import { PendingSignUp } from "./PendingSignUp.ts";
import { StepDatabase } from "./StepDatabase.ts";

/** A phone keeps the sign-up in a database of its own, which goes with the app. */
export const layer = Layer.effect(PendingSignUp.Store)(StepDatabase.make("sign-up"));
