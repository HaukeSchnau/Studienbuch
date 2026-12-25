import { useSegments } from "expo-router";
import { useState } from "react";
import type { LayoutRectangle } from "react-native";

/** The shown tab's route group, such as `(noten)`, also while a page or a sheet lies above it. */
export function useCurrentTab(): string | undefined {
  const [group, tab]: ReadonlyArray<string> = useSegments();
  const inTabs = group === "(tabs)" ? tab : undefined;
  const [last, setLast] = useState(inTabs);
  const shown = inTabs ?? last;

  if (shown !== last) setLast(shown);

  return shown;
}

/** Where each tab lies in its bar, reported by the tabs' own layout. */
export function usePlaces() {
  const [places, setPlaces] = useState<Readonly<Record<string, LayoutRectangle>>>({});

  return {
    places,
    place: (name: string, at: LayoutRectangle) =>
      setPlaces((before) => ({ ...before, [name]: at })),
  };
}
