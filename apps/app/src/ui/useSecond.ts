import { useStableCallback } from "@stu/ui/useStableCallback";
import { type Href, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { OnSecondPage } from "./OnSecondPage.ts";
import { usePages } from "./TwoPages.tsx";
import { useWayBack } from "./useWayBack.ts";

// Where two pages fit, a list's screen has both, and its address keeps what the second one shows and the
// page touched last. On a phone the second is a page above the list. These two hooks lead from one to the
// other.

export interface SecondOptions {
  /** The param that names what the second page shows, such as "aufgabe". */
  readonly param: string;
  /** What it shows, by its id: the student's choice, or what the list offers first. */
  readonly chosen: string | undefined;
  /** It is no longer there, so a phone that closes doesn't show it. */
  readonly gone?: boolean;
  /** It holds the whole page, so a phone that closes leaves it where it is. */
  readonly whole?: boolean;
  /** The page a tap opens on a phone. */
  readonly detail: (id: string) => Href;
}

/** The second page beside or below a list, for the list's screen. */
export function useSecond({ param, chosen, gone = false, whole = false, detail }: SecondOptions) {
  const router = useRouter();
  const pages = usePages();
  const focused = useIsFocused();
  const row = useWayBack();
  const { ansicht } = useLocalSearchParams<{ ansicht?: string }>();
  const front = ansicht === param;
  // The one whose title takes the focus, counted, so the same row pressed again gives it once more.
  const [pressed, setPressed] = useState<Pressed>({ id: undefined, times: 0 });

  if (pages === "One" && pressed.id !== undefined) setPressed({ ...pressed, id: undefined });

  const press = (id: string) => setPressed(({ times }) => ({ id, times: times + 1 }));
  const forget = () => router.setParams({ [param]: undefined, ansicht: undefined });

  const fold = useStableCallback((id: string) => {
    // Closed with the second page touched last, a phone shows it above the list, as if tapped there.
    router.setParams({ ansicht: undefined });
    router.push(detail(id));
  });

  const drop = useStableCallback(forget);

  useEffect(() => {
    if (!focused || pages !== "One" || chosen === undefined || whole) return;

    if (gone) drop();
    else if (front) fold(chosen);
  }, [focused, front, gone, whole, pages, chosen, drop, fold]);

  return {
    /** The second page was touched last. */
    front,
    /** Which press the second page's title takes the focus for, or none. */
    focuses: pressed.id !== undefined && pressed.id === chosen ? pressed.times : undefined,
    press,
    choose: (id: string) => {
      row.remember();
      press(id);
      router.setParams(beside(param, id));
    },
    /** The list goes back to what it offers first. */
    forget,
    touch: (page: "First" | "Second") => {
      if (front === (page === "Second")) return;

      // Named with it, so a phone that closes shows the page touched, whatever comes first by then.
      router.setParams(
        page === "Second" && chosen !== undefined ? beside(param, chosen) : { ansicht: undefined },
      );
    },
  };
}

interface Pressed {
  readonly id: string | undefined;
  readonly times: number;
}

/** The list's address with `id` on its second page, which was touched last. */
export const beside = (param: string, id: string) => ({ [param]: id, ansicht: param });

/**
 * Leads from a page of its own to the list with it beside, once two pages fit, where the list has it. The
 * page would start anew there, so one that calls the function returned, for `OnSecondPage.Own`, stays.
 */
export function useLeadsBeside(listed: boolean, lead: () => void) {
  const pages = usePages();
  const focused = useIsFocused();
  // It may stand beside that list already, on half a page that is as wide as two.
  const own = OnSecondPage.use() === undefined;
  const [stays, setStays] = useState(false);
  const leads = listed && own && focused && !stays && pages !== "One";
  const go = useStableCallback(lead);

  useEffect(() => {
    if (leads) go();
  }, [leads, go]);

  return useStableCallback((whole: boolean) => {
    if (whole) setStays(true);
  });
}
