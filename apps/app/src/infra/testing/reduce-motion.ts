import { commands } from "vite-plus/test/browser";

declare module "vite-plus/test/browser" {
  interface BrowserCommands {
    /** vite.config.ts's command, which sets the page's `prefers-reduced-motion`. */
    readonly emulateReducedMotion: (reduce: boolean) => Promise<void>;
  }
}

/** Asks the browser for less motion until the test ends. Acquire it with `await using`. */
export async function reduceMotion(): Promise<AsyncDisposable> {
  await commands.emulateReducedMotion(true);

  return { [Symbol.asyncDispose]: () => commands.emulateReducedMotion(false) };
}
