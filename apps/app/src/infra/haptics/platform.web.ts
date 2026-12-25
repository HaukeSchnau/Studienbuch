import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Haptics } from "./Haptics.ts";

/** The web has no haptics. */
export const layer = Layer.succeed(Haptics.Service)({ play: () => Effect.void });
