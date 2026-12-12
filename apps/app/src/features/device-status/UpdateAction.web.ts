import * as Effect from "effect/Effect";
import { Logging } from "../../infra/telemetry/Logging.ts";

// The update banner's way to a build the server accepts, in the browser.

export * as UpdateAction from "./UpdateAction.web.ts";

export const label = "Neu laden";

/**
 * A reload. Online it brings the release the server serves, since the service worker asks the
 * network first for a page (public/sw.js).
 */
export const press = Logging.runtime.fn<void>()(() => Effect.sync(() => window.location.reload()));
