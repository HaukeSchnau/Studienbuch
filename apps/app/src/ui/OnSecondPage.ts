/**
 * What stands on a second page knows it here, so a page of its own can stand beside a list unchanged:
 * `HeroScreen` then draws it with the smaller head and without a way back.
 */
import type { Pages } from "@stu/ui/Pages";
import { type Href, useRouter } from "expo-router";
import { createContext, use as read, useLayoutEffect, useState } from "react";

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

const OnItsOwn = createContext<((whole: boolean) => void) | undefined>(undefined);

/** Around a page on its own address that leads to its list once two pages fit: hears `useWhole` there. */
export const Own = OnItsOwn.Provider;

/**
 * While `is` true, what stands beside a list takes the whole page, as a new Notfallkarte does: a press on
 * the list would take it away. It keeps its place as a phone folds and unfolds, too.
 */
export function useWhole(is: boolean) {
  const own = read(OnItsOwn);
  const take = use()?.takeWhole ?? own;

  // Before the browser paints, so it never shows beside the list.
  useLayoutEffect(() => {
    if (!is) return undefined;

    take?.(true);

    return () => take?.(false);
  }, [is, take]);
}

/**
 * For a list whose second page may take the whole one: the page that has it, by its name, whatever the
 * list's address says meanwhile. On a phone that closed it stays when it is done, because its next step
 * still runs there, until the student leaves or two pages fit again.
 */
export function useHeld<Name extends string>(chosen: Name, both: boolean) {
  const [wants, takeWhole] = useState(false);
  const [held, hold] = useState<Name | undefined>(undefined);

  if (wants && held === undefined) hold(chosen);

  if (!wants && held !== undefined && both) hold(undefined);

  return {
    held,
    takeWhole,
    release: () => {
      takeWhole(false);
      hold(undefined);
    },
  };
}

/** The way out of a finished page: back to the one before, or to `fallback`. */
export function useLeave(fallback: Href) {
  const router = useRouter();
  const leave = use()?.leave;

  return leave ?? (() => Navigate.back(router, fallback));
}
