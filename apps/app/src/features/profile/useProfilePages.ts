import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";

import type { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { usePages } from "../../ui/TwoPages.tsx";
import { useSecond } from "../../ui/useSecond.ts";
import { ProfilePages } from "./ProfilePages.ts";

/** The page beside Profil's list, "Geräte und Schlüssel" until the student chooses, and what its rows do. */
export function useProfilePages() {
  const router = useRouter();
  const arrangement = usePages();
  const { seite } = useLocalSearchParams<{ seite?: string }>();
  const chosen = ProfilePages.isName(seite) ? seite : "geraete";
  // The page took the list's place, and how often one was left, which starts it anew.
  const [whole, takeWhole] = useState(false);
  const [left, setLeft] = useState(0);

  const { focuses, choose, touch } = useSecond({
    param: ProfilePages.param,
    chosen,
    whole,
    detail: (name) => ProfilePages.routes[ProfilePages.isName(name) ? name : "geraete"],
  });

  const both = arrangement !== "One";

  const standing: OnSecondPage.Standing = {
    arrangement,
    sheet: true,
    focuses,
    whole,
    takeWhole,
    leave: () => {
      takeWhole(false);
      setLeft(left + 1);
    },
  };

  return {
    arrangement,
    chosen,
    whole,
    touch,
    standing,
    round: `${chosen}-${String(left)}`,
    /** What a row does that has its page beside the list, and whether it is that one now. */
    row: (name: ProfilePages.Name) => ({
      chosen: both ? name === chosen : undefined,
      onPress: () => {
        if (both) choose(name);
        else router.push(ProfilePages.routes[name]);
      },
    }),
  };
}

/** What a row of Profil's list gets. */
export type ProfileRow = ReturnType<ReturnType<typeof useProfilePages>["row"]>;
