/// <reference lib="dom" />
import { type ComponentRef, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

import { type Ends, follow, turn } from "./paging.ts";
import { Springs } from "./Springs.ts";
import { useDrag } from "./useDrag.web.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

/** How far the pages stand from their layout now, mid-transition too. */
const offset = (element: HTMLElement) => new DOMMatrix(getComputedStyle(element).transform).m41;

/**
 * usePaging.ts on the web: the handlers for the window around the pages, and the ref of the view that
 * moves. It writes the transform itself, so a drag draws no page again.
 */
export function usePaging(
  page: number,
  ends: Ends,
  onTurn: (page: number) => void,
  onTouch: (going: number) => void,
) {
  const track = useRef<ComponentRef<typeof View>>(null);
  // Which page stood in the window, with fractions, once the finger took them.
  const from = useRef(page);
  const shown = useRef<number>(undefined);
  const still = useReducedMotion();

  const settle = (element: HTMLElement, to: number, speed: number) => {
    const width = element.offsetWidth;
    const way = -to * width - offset(element);

    const { transitionDuration, transitionTimingFunction } =
      still || Math.abs(way) < 1
        ? { transitionDuration: "0ms", transitionTimingFunction: "linear" }
        : Springs.css("page", speed / way);

    Object.assign(element.style, {
      transition: `transform ${transitionDuration} ${transitionTimingFunction}`,
      transform: `translateX(${String(-to * 100)}%)`,
    });
    shown.current = to;
  };

  const { handlers, drop } = useDrag({
    axis: "x",
    onTouch: () => onTouch(shown.current ?? page),
    onTake: () => {
      const element = elementOf(track.current);

      if (element !== undefined) from.current = -offset(element) / element.offsetWidth;

      return element;
    },
    onMove: (dx) => {
      Object.assign(elementOf(track.current)?.style ?? {}, {
        transition: "none",
        transform: `translateX(calc(${String(-from.current * 100)}% + ${String(follow(dx, ends))}px))`,
      });
    },
    onRelease: ({ by: dx, speed, cancelled }) => {
      const element = elementOf(track.current);

      if (element === undefined) return;

      const going = shown.current ?? page;

      // Until the screen has drawn the page of the last turn, a swipe turns no further.
      const to =
        cancelled || going !== page ? going : page + turn(dx, speed, element.offsetWidth, ends);

      settle(element, to, speed);

      if (to !== going) onTurn(to);
    },
  });

  const bring = useEffectEvent((page: number) => {
    const element = elementOf(track.current);

    // The finger brought it here, and it is settling with the finger's speed.
    if (element === undefined || shown.current === page) return;

    // Something else turned the page, such as "Heute", and a drag that goes on would tear it back.
    drop();

    const before = shown.current;

    // The first page is simply there, and a page further off comes in from the side.
    if (before === undefined || Math.abs(page - before) > 1) {
      const start = before === undefined ? page : page - Math.sign(page - before);

      Object.assign(element.style, {
        transition: "none",
        transform: `translateX(${String(-start * 100)}%)`,
      });
    }

    if (before === undefined) shown.current = page;
    else settle(element, page, 0);
  });

  // Only a new page moves them: the finger may have turned to one that this render doesn't know yet.
  useLayoutEffect(() => bring(page), [page]);

  return { track, window: handlers };
}
