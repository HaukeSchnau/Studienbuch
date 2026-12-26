import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useState } from "react";

import { OnSecondPage } from "../../ui/OnSecondPage.ts";
import { usePages } from "../../ui/TwoPages.tsx";
import { useSecond } from "../../ui/useSecond.ts";
import { ProfilePages } from "./ProfilePages.ts";

/** The page beside Profil's list, "Geräte und Schlüssel" until the student chooses, and what its rows do. */
export function useProfilePages() {
  const router = useRouter();
  const arrangement = usePages();
  const { seite, ansicht } = useLocalSearchParams<{ seite?: string; ansicht?: string }>();
  const both = arrangement !== "One";
  const focused = useIsFocused();
  const named = ProfilePages.isName(seite) ? seite : "geraete";
  const { held, takeWhole, release } = OnSecondPage.useHeld(named, both);
  const whole = held !== undefined;
  const chosen = held ?? named;
  // How often a page was left, which starts it anew.
  const [left, setLeft] = useState(0);
  const [leaves, setLeaves] = useState(false);

  // Not before the address says so: until then a phone that closed would open the page again (`useSecond`).
  if (leaves && (both || ansicht !== ProfilePages.param)) {
    setLeaves(false);
    release();
    setLeft(left + 1);
  }

  // The name in the web's rail leads to Profil without a page, and this one isn't done.
  const lost = focused && whole && named !== held;

  useEffect(() => {
    if (lost) router.setParams({ [ProfilePages.param]: held });
  }, [lost, held, router]);

  const { focuses, choose, touch } = useSecond({
    param: ProfilePages.param,
    chosen,
    whole,
    detail: (name) => ProfilePages.routes[ProfilePages.isName(name) ? name : "geraete"],
  });

  const standing: OnSecondPage.Standing = {
    arrangement,
    sheet: true,
    focuses,
    whole,
    takeWhole,
    leave: () => {
      if (!both) router.setParams({ ansicht: undefined });

      setLeaves(true);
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
