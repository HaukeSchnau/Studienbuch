import * as Option from "effect/Option";
import { useState } from "react";

/**
 * The first `value` there is, whatever it turns into later: what a sheet decides as it opens. Before
 * that, none.
 */
export function useFirst<A>(value: Option.Option<A>): Option.Option<A> {
  const [first, setFirst] = useState(value);

  if (Option.isNone(first) && Option.isSome(value)) setFirst(value);

  return Option.orElse(first, () => value);
}
