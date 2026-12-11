import type { ImperativeRouter } from "expo-router";

// Where the Fehlzeiten screens live in the Übersicht's and Meine Woche's stacks, so every link to
// one names it the same. The list takes the term as its `halbjahr` param.

export * as AbsencesRoutes from "./AbsencesRoutes.ts";

export const list = "/fehlzeiten";

export const add = "/fehlzeiten/neu";

/**
 * Back to the screen before, or to `fallback` when the page was opened by its address and nothing
 * lies behind it in the stack, as on the web after a reload.
 */
export const back = (router: ImperativeRouter, fallback: typeof list | "/") => {
  if (router.canGoBack()) router.back();
  else router.replace(fallback);
};
