/**
 * What stands on a second page knows it here, so a page of its own can stand beside a list unchanged:
 * `HeroScreen` then draws it with the smaller head and without a way back.
 */
import type { Pages } from "@stu/ui/Pages";
import { type Href, useRouter } from "expo-router";
import { createContext, use as read, useLayoutEffect } from "react";

import { Navigate } from "./navigation/Navigate.ts";

export * as OnSecondPage from "./OnSecondPage.ts";

export interface Standing {
  readonly arrangement: Pages.Arrangement;
  /** `TwoPagesProps.sheet` */
  readonly sheet: boolean;
  /** Which press the title takes the focus for (`useSecond`). */
  readonly focuses: number | undefined;
  /** It takes the list's place too (`useWhole`). */
  readonly whole: boolean;
  readonly takeWhole: (whole: boolean) => void;
  /** What the way back does on a page of its own: it starts anew beside the list. */
  readonly leave: () => void;
}

const Around = createContext<Standing | undefined>(undefined);

export const Provider = Around.Provider;

/** `undefined` on a page of its own. */
export const use = () => read(Around);

/**
 * While `is` true, what stands beside a list takes the whole page, as a new Notfallkarte does: a press on
 * the list would take it away. It keeps its place as a phone folds, too.
 */
export function useWhole(is: boolean) {
  const take = use()?.takeWhole;

  // Before the browser paints, so it never shows beside the list.
  useLayoutEffect(() => {
    if (!is) return undefined;

    take?.(true);

    return () => take?.(false);
  }, [is, take]);
}

/** The way out of a finished page: back to the one before, or to `fallback`. */
export function useLeave(fallback: Href) {
  const router = useRouter();
  const leave = use()?.leave;

  return leave ?? (() => Navigate.back(router, fallback));
}
