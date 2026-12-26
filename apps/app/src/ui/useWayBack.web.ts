/// <reference lib="dom" />
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useFocusEffect } from "expo-router";
import { useCallback, useRef } from "react";

/**
 * Escape hands the focus back to what opened something beside it, such as a homework's row: call
 * `remember` as it opens. A dialog over the page keeps its own Escape.
 */
export function useWayBack() {
  const opener = useRef<HTMLElement>(undefined);

  const press = useStableCallback((event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;

    const dialog = document.activeElement?.closest("[role=dialog]") ?? null;

    if (dialog !== null) return;

    opener.current?.focus();
  });

  useFocusEffect(
    useCallback(() => {
      document.addEventListener("keydown", press);

      return () => document.removeEventListener("keydown", press);
    }, [press]),
  );

  return {
    remember: () => {
      const at = document.activeElement;

      opener.current = at instanceof HTMLElement ? at : undefined;
    },
  };
}
