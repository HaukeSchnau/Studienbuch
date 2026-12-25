import { useEffect, useRef } from "react";

/**
 * Runs what follows a step only while the component that asks for this is on the screen. The step
 * may end after the student left the page, and then nothing should start behind them.
 */
export function useWhileShown() {
  const shown = useRef(false);

  useEffect(() => {
    shown.current = true;

    return () => {
      shown.current = false;
    };
  }, []);

  return (next: () => void) => () => {
    if (shown.current) next();
  };
}
