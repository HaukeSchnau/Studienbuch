/// <reference lib="dom" />
import { useEffect, useRef, type ComponentRef } from "react";
import type { View } from "react-native";

import type { FocusGoesOn } from "./useFocusGoesOn.ts";

/** The box of the first row after `row` that isn't ticked. A ticked one is leaving too. */
const nextBox = (row: Element): HTMLElement | undefined => {
  const next = row.nextElementSibling;

  if (next === null) return undefined;

  const box = next.querySelector('[role="checkbox"][aria-checked="false"]');

  return box instanceof HTMLElement ? box : nextBox(next);
};

/**
 * useFocusGoesOn.ts on the web. The focus goes on as the row starts to go, because its ring goes with
 * it. A mouse draws no ring, and a student who moved on in the meantime stays where they are.
 */
export function useFocusGoesOn({ leaves, after, last }: FocusGoesOn) {
  const ref = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    if (!leaves || last === undefined) return;

    const timer = setTimeout(() => {
      const row: unknown = ref.current;
      const held = document.activeElement;

      if (!(row instanceof HTMLElement) || held === null) return;

      if (!row.contains(held) || !held.matches(":focus-visible")) return;

      const next: unknown = nextBox(row) ?? last();

      if (next instanceof HTMLElement) next.focus();
    }, after);

    return () => clearTimeout(timer);
  }, [leaves, after, last]);

  return ref;
}
