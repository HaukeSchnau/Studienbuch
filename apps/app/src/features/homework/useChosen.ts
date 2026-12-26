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

  // Kept once shown: ticking the first open one makes another the first while its sheet still lies there.
  const [shown, setShown] = useState<string | undefined>(undefined);
  // The one the student pressed here, whose sheet takes the focus.
  const [pressed, setPressed] = useState<string | undefined>(undefined);

  // By when it is due, and without an open one the one done last.
  const first =
    homework === undefined ? undefined : HomeworkItem.groups(homework, today)[0]?.homework[0]?.id;

  if (shown === undefined && first !== undefined) setShown(first);

  const chosen = aufgabe ?? shown;
  const front = ansicht === HomeworkRoutes.sheetView;

  // Closed with the sheet touched last, a phone shows it above the list, as if tapped there.
  useEffect(() => {
    if (!focused || !front || pages !== "One" || chosen === undefined) return;

    router.setParams({ ansicht: undefined });
    router.push(HomeworkRoutes.detail(chosen));
  }, [focused, front, pages, chosen, router]);

  return {
    chosen,
    /** The sheet to show once the chosen one has left: the first open one. */
    next: first === chosen ? undefined : first,
    focuses: pressed !== undefined && pressed === chosen,
    choose: (id: string) => {
      row.remember();
      setPressed(id);
      router.setParams(HomeworkRoutes.beside(id).params);
    },
    goOn: () => {
      setPressed(undefined);
      setShown(first);
      router.setParams({ aufgabe: first, ansicht: undefined });
    },
    touch: (page: "First" | "Second") => {
      if (front !== (page === "Second")) {
        router.setParams({ ansicht: page === "Second" ? HomeworkRoutes.sheetView : undefined });
      }
    },
  };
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
