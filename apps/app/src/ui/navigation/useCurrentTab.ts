import { useSegments } from "expo-router";
import { useState } from "react";
import type { LayoutRectangle } from "react-native";

import type { Arrangement } from "./useArrangement.ts";

/** The shown tab's route group, such as `(noten)`, also while a page or a sheet lies above it. */
export function useCurrentTab(): string | undefined {
  const [group, tab]: ReadonlyArray<string> = useSegments();
  const inTabs = group === "(tabs)" ? tab : undefined;
  const [last, setLast] = useState(inTabs);
  const shown = inTabs ?? last;

  if (shown !== last) setLast(shown);

  return shown;
}

/**
 * Where each tab lies in the bar or rail, reported by the tabs' own layout. Another arrangement
 * starts without places, so the highlight doesn't fly in from the last one's.
 */
export function usePlaces(arrangement: Arrangement) {
  const [held, setHeld] = useState<Places>({ arrangement, at: nowhere });

  return {
    places: held.arrangement === arrangement ? held.at : nowhere,
    place: (name: string, at: LayoutRectangle) =>
      setHeld((before) => {
        const known = before.arrangement === arrangement ? before.at : nowhere;

        return { arrangement, at: { ...known, [name]: at } };
      }),
  };
}

const nowhere: Places["at"] = {};

interface Places {
  readonly arrangement: Arrangement;
  readonly at: Readonly<Record<string, LayoutRectangle>>;
}
