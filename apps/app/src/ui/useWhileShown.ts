import { useIsOpen } from "./useIsOpen.ts";

/**
 * Runs what follows a step only while the page that asks for this is in front. The step may end after
 * the student went back or to another tab, whose pages stay mounted behind each other, and then nothing
 * should start behind them.
 */
export function useWhileShown() {
  const isOpen = useIsOpen();

  return (next: () => void) => () => {
    if (isOpen()) next();
  };
}
