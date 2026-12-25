import { useEffect, useState } from "react";

/**
 * `value` once it has stayed the same for `after` milliseconds, and until then the one before. For
 * work that would hold up a movement and can wait until that has come to rest. The second part settles
 * on a value at once.
 */
export function useSettled<A>(value: A, after: number) {
  const [settled, setSettled] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => setSettled(() => value), after);

    return () => clearTimeout(timer);
  }, [value, after]);

  return [settled, (at: A) => setSettled(() => at)] as const;
}
