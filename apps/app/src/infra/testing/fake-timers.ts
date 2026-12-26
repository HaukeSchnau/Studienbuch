import { vi } from "@effect/vitest";
import type { Locator } from "vite-plus/test/browser";

/**
 * Holds the page's clock until the test ends, for something the component does after a while by itself.
 * `vi.advanceTimersByTime` moves it. Acquire it with `using`, once the screen under test is shown.
 *
 * Vitest moves it too, as long as a click or an `expect.element` waits: by seconds on a busy machine. So
 * press with {@link press}, and pass `expect.element` the interval 0.
 */
export function fakeTimers(): Disposable {
  vi.useFakeTimers();

  return { [Symbol.dispose]: () => vi.useRealTimers() };
}

/** Presses without a real click, because waiting for the browser would move the held clock. */
export const press = (on: Locator) =>
  on.element().dispatchEvent(new MouseEvent("click", { bubbles: true }));
