import type { Href, ImperativeRouter } from "expo-router";

export * as Navigate from "./Navigate.ts";

/**
 * Back to the screen before, or to `fallback` when the page was opened by its address and nothing
 * lies behind it in the stack, as on the web after a reload.
 */
export const back = (router: ImperativeRouter, fallback: Href) => {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
};
