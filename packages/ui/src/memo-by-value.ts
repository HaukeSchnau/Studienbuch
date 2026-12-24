import * as Equal from "effect/Equal";
import { type FunctionComponent, memo } from "react";

/**
 * `component`, rendered again only when its props change by value (Effect's `Equal`): for the rows
 * of a long list whose data is read anew on every change, as equal rows in new objects. The React
 * Compiler compares props by reference. Pass handlers that keep one identity.
 */
export const memoByValue = <P extends object>(component: FunctionComponent<P>) =>
  // oxlint-disable-next-line schnau/no-ad-hoc-state-or-effects -- the compiler compares by reference, see above.
  memo(component, Equal.equals);
