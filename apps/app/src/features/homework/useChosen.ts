import { HomeworkItem } from "@stu/domain-ui/homework/HomeworkItem";
import type { CivilTime } from "@stu/core";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import { usePages } from "../../ui/TwoPages.tsx";
import { useLeadsBeside, useSecond } from "../../ui/useSecond.ts";
import { HomeworkRoutes } from "./HomeworkRoutes.ts";

/** The homework whose sheet lies beside the list: the one the student chose, else the first open one. */
export function useChosen(
  homework: ReadonlyArray<HomeworkItem.Source> | undefined,
  today: CivilTime.PlainDate,
) {
  const pages = usePages();
  const { aufgabe } = useLocalSearchParams<{ aufgabe?: string }>();

  // Kept while it lies there: ticking the first open one makes another the first before its sheet leaves.
  const [shown, setShown] = useState<string | undefined>(undefined);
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

  const chosen = aufgabe ?? kept ?? first;

  const { front, press, forget, focuses, choose, touch } = useSecond({
    param: HomeworkRoutes.param,
    chosen,
    // Deleted on its own page, or while its sheet lay beside.
    gone: homework !== undefined && !holds(chosen),
    detail: HomeworkRoutes.detail,
  });

  return {
    chosen,
    /** The sheet to show once the chosen one has left: the first open one. */
    next: first === chosen ? undefined : first,
    focuses,
    choose,
    touch,
    /** The chosen one's sheet has left, for the next one. */
    goOn: (deleted: boolean) => {
      const next = first === chosen ? firstBut(chosen) : first;

      if (deleted) setLeft(chosen);

      // The focus went with the sheet it was on, as "Löschen" always is. From the list it stays there.
      if ((front || deleted) && next !== undefined) press(next);

      setShown(next);
      forget();
    },
  };
}

/** Leads from a homework's own page to the list with its sheet beside, once two pages fit. */
export function useBesideList(id: string) {
  const router = useRouter();

  // Back to the list where it lies below, with its place in it.
  useLeadsBeside(true, () => router.dismissTo(HomeworkRoutes.beside(id)));
}
