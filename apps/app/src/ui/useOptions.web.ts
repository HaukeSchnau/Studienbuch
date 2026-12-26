/// <reference lib="dom" />
import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

const steps = new Map([
  ["ArrowRight", 1],
  ["ArrowDown", 1],
  ["ArrowLeft", -1],
  ["ArrowUp", -1],
]);

const optionsIn = (group: HTMLElement) =>
  [...group.querySelectorAll<HTMLElement>('[role="radio"], [role="checkbox"]')].filter(
    (option) => option.ariaDisabled !== "true",
  );

/**
 * useOptions.ts in the browser. The arrow keys only move the focus, and Space or Enter chooses, since
 * a choice closes the options.
 */
export function useOptions(arrives: boolean, _after: number) {
  const heading = useRef<ComponentRef<typeof View>>(null);
  const options = useRef<ComponentRef<typeof View>>(null);

  useEffect(() => {
    const group: unknown = options.current;

    if (!arrives || !(group instanceof HTMLElement)) return;

    const all = optionsIn(group);

    // They have no height yet, so the browser's own scroll would go astray; `useShown` scrolls.
    (all.find((option) => option.ariaChecked === "true") ?? all[0])?.focus({
      preventScroll: true,
    });
  }, [arrives]);

  useEffect(() => {
    const group: unknown = options.current;

    if (!(group instanceof HTMLElement)) return;

    const move = (event: KeyboardEvent) => {
      const step = steps.get(event.key);
      const all = optionsIn(group);
      const at = all.findIndex((option) => option === document.activeElement);

      if (step === undefined || at < 0) return;

      event.preventDefault();
      all[(at + step + all.length) % all.length]?.focus();
    };

    group.addEventListener("keydown", move);

    return () => group.removeEventListener("keydown", move);
  }, []);

  return { heading, options };
}
