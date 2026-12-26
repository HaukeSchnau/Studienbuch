import type { ReactNode } from "react";

import { Fold } from "./Fold.tsx";
import { useUnfold } from "./useUnfold.ts";

/**
 * What a button folds out and in again, such as the ways to a new photo. Folded in it isn't there at
 * all, so neither the keyboard nor a screen reader finds it.
 */
export function Unfold({
  open,
  children,
}: {
  readonly open: boolean;
  readonly children: ReactNode;
}) {
  const { there, arrives } = useUnfold(open);

  return there ? (
    <Fold open={open} arrives={arrives}>
      {children}
    </Fold>
  ) : null;
}
