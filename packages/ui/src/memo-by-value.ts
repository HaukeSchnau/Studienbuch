import * as Equal from "effect/Equal";
import { type FunctionComponent, memo } from "react";

/**
 * `component`, rendered again only when its props change by value (Effect's `Equal`): for the rows
 * of a long list whose data is read anew on every change, as equal rows in new objects. The React
 * Compiler compares props by reference. Pass handlers that keep one identity.
 */
export const memoByValue = <P extends object>(component: FunctionComponent<P>) =>
  // oxlint-disable-next-line schnau/no-ad-hoc-state-or-effects -- the compiler compares by reference, see above.
  memo(component, sameProps);

// Copies, because React's development build puts a `key` on the props that warns when read. It isn't
// enumerable, so a copy leaves it out, while `Equal` reads every own property.
const sameProps = <P extends object>(before: P, after: P) =>
  Equal.equals({ ...before }, { ...after });
