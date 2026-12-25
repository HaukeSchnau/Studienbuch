import { vi } from "@effect/vitest";

/**
 * Holds the page's clock until the test ends, for something the component does after a while by itself.
 * `vi.advanceTimersByTime` moves it. Acquire it with `using`, once the screen under test is shown.
 */
export function fakeTimers(): Disposable {
  vi.useFakeTimers();

  return { [Symbol.dispose]: () => vi.useRealTimers() };
}
