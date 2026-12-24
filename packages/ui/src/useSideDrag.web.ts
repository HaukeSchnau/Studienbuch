/// <reference lib="dom" />
import { useRef } from "react";
import type { PointerEvent } from "react-native";

import { grip } from "./paging.ts";

/** A finger that rests this long before it lifts has no speed left, in ms. */
const rests = 80;

interface Drag {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  held: boolean;
  last: { readonly x: number; readonly time: number };
  speed: number;
}

export interface SideDrag {
  /** The finger went down, before anyone knows where it goes. */
  readonly onTouch?: () => void;
  /**
   * The finger went `dx` sideways, far enough to take hold. Answers the element that then gets its
   * events and the click after, or nothing to leave this drag alone.
   */
  readonly onTake: (dx: number) => HTMLElement | undefined;
  /** It moved `dx` points from where it went down. */
  readonly onMove: (dx: number) => void;
  /** It let go after `dx`, at `speed` points per second. */
  readonly onRelease: (end: {
    readonly dx: number;
    readonly speed: number;
    readonly cancelled: boolean;
  }) => void;
}

/**
 * A drag sideways on the web, for what follows the finger, such as a pager's pages: the handlers for
 * the view it starts on, and `drop`, which leaves the rest of a drag alone. Up and down stay with the
 * browser, so give that view `touchAction: "pan-y"`.
 */
export function useSideDrag({ onTouch, onTake, onMove, onRelease }: SideDrag) {
  const drag = useRef<Drag>(undefined);

  const release = ({ nativeEvent, timeStamp }: PointerEvent, cancelled: boolean) => {
    const held = drag.current;

    if (held === undefined || held.pointer !== nativeEvent.pointerId) return;

    drag.current = undefined;

    if (!held.held) return;

    onRelease({
      dx: held.last.x - held.x,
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
        last: { x: event.clientX, time: timeStamp },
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

      const dx = event.clientX - held.x;

      if (!held.held) {
        const dy = event.clientY - held.y;

        if (Math.hypot(dx, dy) < grip) return;

        const element = Math.abs(dy) > Math.abs(dx) ? undefined : onTake(dx);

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
      held.speed = 0.6 * held.speed + (0.4 * (event.clientX - held.last.x)) / passed;
      held.last = { x: event.clientX, time: timeStamp };
      onMove(dx);
    },
    onPointerUp: (event: PointerEvent) => release(event, false),
    onPointerCancel: (event: PointerEvent) => release(event, true),
  };

  const drop = () => {
    drag.current = undefined;
  };

  return { handlers, drop };
}
