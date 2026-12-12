import { Textless } from "@stu/sync";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";

export * as Logging from "./Logging.ts";

// Every atom runtime, the sync engine's included, logs through `Textless.loggers`. On the web its
// lines land in the browser's console and on phones in the platform's log, and a failure there
// can quote a row the device opened. A runtime that builds before this line would log with text,
// so `index.ts` imports this module before the router.
Atom.runtime.addGlobalLayer(Textless.loggers);

/**
 * A runtime with only those loggers, for an effect atom that needs no service. An atom without a
 * runtime logs through Effect's own loggers, with text.
 */
export const runtime = Atom.runtime(Layer.empty);
