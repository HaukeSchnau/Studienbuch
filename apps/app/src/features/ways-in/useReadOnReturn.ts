import { RegistryContext } from "@effect/atom-react";
import { useIsFocused } from "expo-router";
import { use, useEffect, useRef } from "react";

import { WaysInState } from "./WaysInState.ts";

/**
 * Beside Profil's list "Geräte und Schlüssel" stays mounted behind the other tabs, so while it `stands`
 * there it reads its list again as the student comes back. A device signed in meanwhile is on it then, as
 * on a phone, which opens the page anew.
 */
export function useReadOnReturn(accountId: string, stands: boolean) {
  // Not `useAtomRefresh`, which mounts the list and so asks the server at once.
  const registry = use(RegistryContext);
  const focused = useIsFocused();
  // The tab may be built before its first visit, which reads the list by itself.
  const visited = useRef(false);
  const left = useRef(false);

  useEffect(() => {
    if (!focused) {
      left.current = visited.current;

      return;
    }

    if (left.current && stands) registry.refresh(WaysInState.listed(accountId));

    visited.current = true;
    left.current = false;
  }, [registry, accountId, focused, stands]);
}
