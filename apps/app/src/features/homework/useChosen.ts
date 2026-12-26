import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import type { CivilTime } from "@stu/core";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { usePages } from "../../ui/TwoPages.tsx";
import { useWayBack } from "../../ui/useWayBack.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";

// Where two pages fit, the list's screen has both, and its address keeps the chosen homework and the page
// touched last. On a phone the sheet is a page above the list. These two hooks lead from one to the other.

/** The homework whose sheet lies beside the list: the one the student chose, else the first open one. */
export function useChosen(
  homework: ReadonlyArray<HomeworkItem.Source> | undefined,
  today: CivilTime.PlainDate,
) {
  const router = useRouter();
  const pages = usePages();
  const focused = useIsFocused();
  const row = useWayBack();

  const { aufgabe, ansicht } = useLocalSearchParams<{ aufgabe?: string; ansicht?: string }>();

  // Kept while it lies there: ticking the first open one makes another the first before its sheet leaves.
  const [shown, setShown] = useState<string | undefined>(undefined);
  // The one whose sheet takes the focus, counted, so the same row pressed again gives it once more.
  const [pressed, setPressed] = useState<Pressed>({ id: undefined, times: 0 });

  // A deleted one whose sheet has left, until the list no longer holds it either.
  const [left, setLeft] = useState<string | undefined>(undefined);

  const holds = (id: string | undefined) => homework?.some((each) => each.id === id) === true;

  /** By when it is due, and without an open one the one done last. */
  const firstBut = (id: string | undefined) =>
    HomeworkItem.groups(homework?.filter((each) => each.id !== id) ?? [], today)[0]?.homework[0]
      ?.id;

  const first = firstBut(left);

  if (left !== undefined && homework !== undefined && !holds(left)) setLeft(undefined);

  // On a phone no sheet lies there, so the next time the phone opens it is the first one then.
  const kept = pages === "One" ? undefined : (shown ?? first);

  if (shown !== kept) setShown(kept);

  if (pages === "One" && pressed.id !== undefined) setPressed({ ...pressed, id: undefined });

  const chosen = aufgabe ?? kept ?? first;
  const front = ansicht === HomeworkRoutes.sheetView;
  const gone = homework !== undefined && !holds(chosen);

  const press = (id: string) => setPressed(({ times }) => ({ id, times: times + 1 }));

  useEffect(() => {
    if (!focused || pages !== "One" || chosen === undefined) return;

    // Deleted on its own page, or while its sheet lay beside.
    if (gone) {
      router.setParams({ aufgabe: undefined, ansicht: undefined });

      return;
    }

    if (!front) return;

    // Closed with the sheet touched last, a phone shows it above the list, as if tapped there.
    router.setParams({ ansicht: undefined });
    router.push(HomeworkRoutes.detail(chosen));
  }, [focused, front, gone, pages, chosen, router]);

  return {
    chosen,
    /** The sheet to show once the chosen one has left: the first open one. */
    next: first === chosen ? undefined : first,
    /** Which press the sheet takes the focus for, or none. */
    focuses: pressed.id !== undefined && pressed.id === chosen ? pressed.times : undefined,
    choose: (id: string) => {
      row.remember();
      press(id);
      router.setParams(HomeworkRoutes.beside(id).params);
    },
    /** The chosen one's sheet has left, for the next one. */
    goOn: (deleted: boolean) => {
      const next = first === chosen ? firstBut(chosen) : first;

      if (deleted) setLeft(chosen);

      // The focus went with the sheet it was on, as "Löschen" always is. From the list it stays there.
      if ((front || deleted) && next !== undefined) press(next);

      setShown(next);
      router.setParams({ aufgabe: undefined, ansicht: undefined });
    },
    touch: (page: "First" | "Second") => {
      if (front === (page === "Second")) return;

      // Named with it, so a phone that closes shows the sheet touched, whichever is the first by then.
      router.setParams(
        page === "Second" && chosen !== undefined
          ? HomeworkRoutes.beside(chosen).params
          : { ansicht: undefined },
      );
    },
  };
}

interface Pressed {
  readonly id: string | undefined;
  readonly times: number;
}

/** Leads from a homework's own page to the list with its sheet beside, once two pages fit. */
export function useBesideList(id: string) {
  const router = useRouter();
  const pages = usePages();
  const focused = useIsFocused();

  useEffect(() => {
    // Back to the list where it lies below, with its place in it.
    if (focused && pages !== "One") router.dismissTo(HomeworkRoutes.beside(id));
  }, [focused, pages, id, router]);
}
