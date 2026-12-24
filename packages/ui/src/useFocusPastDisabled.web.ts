/// <reference lib="dom" />
import { useEffect, useLayoutEffect, useRef, type ComponentRef, type RefObject } from "react";
import type { View } from "react-native";

/** useFocusPastDisabled.ts on the web. */
export function useFocusPastDisabled(
  disabled: boolean,
  neighbour?: RefObject<ComponentRef<typeof View> | null>,
) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  // Whether the button has the focus, or had it until the browser took it for being disabled.
  const held = useRef(false);

  useLayoutEffect(() => {
    const element: unknown = ref.current;

    if (!(element instanceof HTMLElement)) return;

    const focused = () => {
      held.current = true;
    };

    const blurred = () => {
      held.current = element.matches(":disabled");
    };

    element.addEventListener("focus", focused);
    element.addEventListener("blur", blurred);

    return () => {
      element.removeEventListener("focus", focused);
      element.removeEventListener("blur", blurred);
    };
  }, []);

  // After an error box above the button took the focus (useFocusWhenLost), so that one wins. On
  // every render, because the neighbour may only appear while the button is disabled.
  useEffect(() => {
    const button: unknown = ref.current;
    const active = document.activeElement;
    // Firefox drops the focus later than Chrome, so there the disabled button may still have it.
    const free = active === null || active === document.body || active === button;

    if (!held.current || !free) return;

    const next: unknown = disabled ? neighbour?.current : button;

    if (next instanceof HTMLElement) next.focus();

    // Handed over, so a later render doesn't take the focus back from where the student put it.
    if (document.activeElement === next) held.current = !disabled;
  });

  return ref;
}
