/// <reference lib="dom" />
import { useEffect, useRef, type ComponentRef } from "react";
import type { View } from "react-native";

import type { FocusComesBack } from "./useFocusComesBack.ts";
import { keeping } from "./useKeptFocus.web.ts";
import { useStableCallback } from "./useStableCallback.ts";

/**
 * useFocusComesBack.ts on the web. The closed page takes its focus with it, and `useKeptFocus` still
 * knows which item had it. A focus that is somewhere else by now stays there.
 */
export function useFocusComesBack({ visible, placeOf, last }: FocusComesBack) {
  const ref = useRef<ComponentRef<typeof View>>(null);

  const comeBack = useStableCallback(() => {
    const list: unknown = ref.current;
    const left = keeping();
    const place = left === undefined ? undefined : placeOf(left.key);
    const held = document.activeElement;

    if (place === undefined || !(list instanceof HTMLElement)) return;

    if (held !== null && held !== document.body && held !== left?.control) return;

    const open = list.querySelectorAll('[role="checkbox"][aria-checked="false"]');
    const next: unknown = open.item(place) ?? last();

    if (next instanceof HTMLElement) next.focus();
  });

  useEffect(() => {
    if (visible) comeBack();
  }, [visible, comeBack]);

  return ref;
}
