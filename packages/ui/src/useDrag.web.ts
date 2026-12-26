/// <reference lib="dom" />
import { useRef } from "react";
import type { PointerEvent } from "react-native";

import { grip } from "./paging.ts";

/** A finger that rests this long before it lifts has no speed left, in ms. */
const rests = 80;

interface Held {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  held: boolean;
  last: { readonly at: number; readonly time: number };
  speed: number;
}

export interface Drag {
  /** Which way it goes: sideways, or up and down. */
  readonly axis: "x" | "y";
  /** The finger went down, before anyone knows where it goes. */
  readonly onTouch?: () => void;
  /**
   * The finger went `by` points along the axis, far enough to take hold. Answers the element that then
   * gets its events and the click after, or nothing to leave this drag alone.
   */
  readonly onTake: (by: number) => HTMLElement | undefined;
  /** It moved `by` points from where it went down. */
  readonly onMove: (by: number) => void;
  /** It let go after `by`, at `speed` points per second. */
  readonly onRelease: (end: {
    readonly by: number;
    readonly speed: number;
    readonly cancelled: boolean;
  }) => void;
}

/**
 * A drag on the web, for what follows the finger, such as a pager's pages or a sheet: the handlers for
 * the view it starts on, and `drop`, which leaves the rest of a drag alone. The other direction stays
 * with the browser, so give that view the `touchAction` for it, such as "pan-y" for a drag sideways.
 */
export function useDrag({ axis, onTouch, onTake, onMove, onRelease }: Drag) {
  const drag = useRef<Held>(undefined);

  const along = (event: { readonly clientX: number; readonly clientY: number }) =>
    axis === "x" ? event.clientX : event.clientY;

  const release = ({ nativeEvent, timeStamp }: PointerEvent, cancelled: boolean) => {
    const held = drag.current;

    if (held === undefined || held.pointer !== nativeEvent.pointerId) return;

    drag.current = undefined;

    if (!held.held) return;

    onRelease({
      by: held.last.at - (axis === "x" ? held.x : held.y),
      speed: cancelled || timeStamp - held.last.time > rests ? 0 : held.speed,
      cancelled,
    });
  };

  const handlers = {
    onPointerDown: ({ nativeEvent: event, timeStamp }: PointerEvent) => {
      if (event.button !== 0 || drag.current?.held === true) return;

      onTouch?.();
      drag.current = {
        pointer: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        held: false,
        last: { at: along(event), time: timeStamp },
        speed: 0,
      };
    },
    onPointerMove: (moved: PointerEvent) => {
      const { nativeEvent: event, timeStamp } = moved;
      const held = drag.current;

      if (held === undefined || held.pointer !== event.pointerId) return;

      // The mouse let go where the view didn't hear it.
      if (event.buttons === 0) {
        release(moved, true);

        return;
      }

      const [dx, dy] = [event.clientX - held.x, event.clientY - held.y];
      const [by, across] = axis === "x" ? [dx, dy] : [dy, dx];

      if (!held.held) {
        if (Math.hypot(dx, dy) < grip) return;

        const element = Math.abs(across) > Math.abs(by) ? undefined : onTake(by);

        if (element === undefined) {
          drag.current = undefined;

          return;
        }

        held.held = true;
        // The browser then sends the click there too, and none to what lies under the finger.
        element.setPointerCapture(event.pointerId);
      }

      const passed = Math.max(1, timeStamp - held.last.time) / 1000;

      // Smoothed, because one late event would read as a flick.
      held.speed = 0.6 * held.speed + (0.4 * (along(event) - held.last.at)) / passed;
      held.last = { at: along(event), time: timeStamp };
      onMove(by);
    },
    onPointerUp: (event: PointerEvent) => release(event, false),
    onPointerCancel: (event: PointerEvent) => release(event, true),
  };

  const drop = () => {
    drag.current = undefined;
  };

  return { handlers, drop };
}
