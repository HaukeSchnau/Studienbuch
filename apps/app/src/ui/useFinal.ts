import { useState } from "react";

/**
 * What a sheet shows: `live`, and from `finish` on the value it is given for good. What was entered is
 * dropped as it is saved, and a sheet still sliding away would otherwise empty before the student's
 * eyes. Once `over`, it takes no more input.
 */
export function useFinal<A>(live: A) {
  const [last, setLast] = useState<{ readonly value: A }>();

  return {
    shown: last === undefined ? live : last.value,
    over: last !== undefined,
    finish: (value: A) => setLast({ value }),
  };
}
