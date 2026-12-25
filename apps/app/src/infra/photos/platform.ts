import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Photos } from "./Photos.ts";

/** The phones show photos taken elsewhere. Their camera and gallery need a new store build. */
export const layer = Layer.succeed(Photos.Service)({
  sources: [],
  pick: () => Effect.succeedNone,
});
