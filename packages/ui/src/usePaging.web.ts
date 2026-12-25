/// <reference lib="dom" />
import { type ComponentRef, useEffectEvent, useLayoutEffect, useRef } from "react";
import type { PointerEvent, View } from "react-native";

import { type Ends, follow, grip, turn } from "./paging.ts";
import { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";

/** A finger that rests this long before it lifts has no speed left, in ms. */
const rests = 80;

interface Drag {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  /** Which page stood in the window, with fractions, once the finger took them. */
  from: number | undefined;
  last: { readonly x: number; readonly time: number };
  speed: number;
}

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
  const drag = useRef<Drag>(undefined);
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

  const bring = useEffectEvent((page: number) => {
    const element = elementOf(track.current);

    // The finger brought it here, and it is settling with the finger's speed.
    if (element === undefined || shown.current === page) return;

    // Something else turned the page, such as "Heute", and a drag that goes on would tear it back.
    drag.current = undefined;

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

  const release = ({ nativeEvent, timeStamp }: PointerEvent, cancelled: boolean) => {
    const held = drag.current;
    const element = elementOf(track.current);

    if (held === undefined || held.pointer !== nativeEvent.pointerId) return;

    drag.current = undefined;

    if (held.from === undefined || element === undefined) return;

    const speed = cancelled || timeStamp - held.last.time > rests ? 0 : held.speed;
    const going = shown.current ?? page;

    // Until the screen has drawn the page of the last turn, a swipe turns no further.
    const to =
      cancelled || going !== page
        ? going
        : page + turn(held.last.x - held.x, speed, element.offsetWidth, ends);

    settle(element, to, speed);

    if (to !== going) onTurn(to);
  };

  return {
    track,
    window: {
      onPointerDown: ({ nativeEvent: event, timeStamp }: PointerEvent) => {
        if (event.button !== 0 || drag.current?.from !== undefined) return;

        onTouch(shown.current ?? page);
        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          from: undefined,
          last: { x: event.clientX, time: timeStamp },
          speed: 0,
        };
      },
      onPointerMove: (moved: PointerEvent) => {
        const { nativeEvent: event, timeStamp } = moved;
        const held = drag.current;
        const element = elementOf(track.current);

        if (held === undefined || held.pointer !== event.pointerId || element === undefined) return;

        // The mouse let go where the window didn't hear it.
        if (event.buttons === 0) {
          release(moved, true);

          return;
        }

        const dx = event.clientX - held.x;

        if (held.from === undefined) {
          const dy = event.clientY - held.y;

          if (Math.hypot(dx, dy) < grip) return;

          if (Math.abs(dy) > Math.abs(dx)) {
            drag.current = undefined;

            return;
          }

          held.from = -offset(element) / element.offsetWidth;
          // The browser then sends the click to the pages, and none to what lies under the finger.
          element.setPointerCapture(event.pointerId);
        }

        const passed = Math.max(1, timeStamp - held.last.time) / 1000;

        // Smoothed, because one late event would read as a flick.
        held.speed = 0.6 * held.speed + (0.4 * (event.clientX - held.last.x)) / passed;
        held.last = { x: event.clientX, time: timeStamp };

        Object.assign(element.style, {
          transition: "none",
          transform: `translateX(calc(${String(-held.from * 100)}% + ${String(follow(dx, ends))}px))`,
        });
      },
      onPointerUp: (event: PointerEvent) => release(event, false),
      onPointerCancel: (event: PointerEvent) => release(event, true),
    },
  };
}
