// The update banner's way to a build the server accepts, in the browser.

export * as UpdateAction from "./UpdateAction.web.ts";

export const label = "Neu laden";

/**
 * Online a reload brings the release the server serves, since the service worker asks the network
 * first for a page (public/sw.js).
 */
export const press = () => window.location.reload();
