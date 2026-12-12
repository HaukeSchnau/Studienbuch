import { Textless } from "@stu/sync";
import * as Atom from "effect/reactivity/Atom";

// Every atom runtime, the sync engine's included, logs through `Textless.loggers`. On the web its
// lines land in the browser's console and on phones in the platform's log, and a failure there
// can quote a row the device opened. A runtime that builds before this line would log with text,
// so `index.ts` imports it before the router.
Atom.runtime.addGlobalLayer(Textless.loggers);
