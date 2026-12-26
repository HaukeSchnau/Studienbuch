import * as Option from "effect/Option";
import { useState } from "react";

/**
 * `value`, or what it was when `keep` was called, once it is gone. A sheet that deletes what it shows
 * keeps it that way while it slides away, and doesn't tell the student that it is missing.
 */
export function useKept<A>(value: Option.Option<A>) {
  const [kept, setKept] = useState<Option.Option<A>>(Option.none());

  return {
    value: Option.orElse(value, () => kept),
    keep: () => setKept(value),
    release: () => setKept(Option.none()),
  };
}
