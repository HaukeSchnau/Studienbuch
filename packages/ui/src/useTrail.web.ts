/// <reference lib="dom" />
import { type ComponentRef, useEffect, useLayoutEffect, useRef } from "react";
import type { PointerEvent, View } from "react-native";

import { elementOf } from "./element-of.web.ts";
import { Springs } from "./Springs.ts";
import type { TrailProps } from "./Trail.tsx";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";
import {
  type Crowd,
  heightsOf,
  lineAt,
  nextStop,
  partAt,
  pose,
  slopeAt,
  type Swell,
  within,
} from "./wave.ts";

/** The pointer goes this far sideways before it takes the marker, so a click or a scroll never does. */
const grip = 8;

/** The marker stays where the pointer left it for this long, in ms. */
const stays = 900;

/** A frame that took longer, as in a tab that was hidden, moves the marker only this many ms on. */
const longest = 34;

/** Where the marker comes in from. */
const outside = -10;

/** What stands on the line, for the trail to move with the marker. */
export interface Riders {
  readonly rest: number;
  readonly width: number;
  readonly swell: Swell;
  /** Moves this element with the marker, until the returned function is called. */
  readonly add: (element: HTMLElement, x: number, crowd: Crowd) => () => void;
}

interface Drag {
  readonly pointer: number;
  readonly x: number;
  readonly y: number;
  /** What still lies between the marker and the pointer, once the pointer took it. */
  gap: number | undefined;
  /** The wave gets the pointer's events itself. */
  captured: boolean;
  /** {@link zoomOf} the wave. */
  readonly zoom: number;
}

/**
 * How far along `wave` the pointer is, in the wave's own points. Its own events count from its edge
 * even where the page has turned it, but in the page's points, as the landing page's phones are zoomed.
 */
const along = (moved: PointerEvent, wave: HTMLElement, zoom: number) => {
  const { offsetX, clientX } = moved.nativeEvent;

  return (isOwn(moved, wave) ? offsetX : clientX - wave.getBoundingClientRect().left) / zoom;
};

/** By how much the page zooms `element`. Safari has no `currentCSSZoom`. */
const zoomOf = (element: Element | null): number =>
  element === null
    ? 1
    : (Number(getComputedStyle(element).zoom) || 1) * zoomOf(element.parentElement);

const isOwn = ({ target }: PointerEvent, wave: HTMLElement) => Object.is(target, wave);

/** How a rider stands with the marker `away` points to its right, as CSS. */
export const standing = (away: number, crowd: Crowd) => {
  const { scale, aside } = pose(away, crowd);

  return `translateX(${aside.toFixed(2)}px) scale(${scale.toFixed(4)})`;
};

/**
 * useTrail.ts on the web: the handlers for the wave and the marker, and the refs of what moves. It
 * writes the styles itself, so a drag draws nothing again.
 */
export function useTrail({
  swell,
  width,
  rest,
  from,
  to,
  ends,
  stops,
  hovers = false,
  bare = false,
  onTake,
  onPart,
}: TrailProps) {
  const line = heightsOf(swell);
  const wave = useRef<ComponentRef<typeof View>>(null);
  const marker = useRef<ComponentRef<typeof View>>(null);
  const gone = useRef<ComponentRef<typeof View>>(null);
  const all = useRef(new Map<HTMLElement, { readonly x: number; readonly crowd: Crowd }>());
  const still = useReducedMotion();
  const place = useRef<number>(undefined);
  // Where the marker is going or stands.
  const target = useRef<number>(undefined);
  const part = useRef<number>(undefined);
  const drag = useRef<Drag>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const frame = useRef<number>(undefined);
  const speed = useRef(0);
  const pull = useRef<Springs.Spring>(Springs.springs.marker);
  // The student moved the marker, and it hasn't returned yet.
  const away = useRef(false);

  // Stable, because the steps of a movement go on when the width or the swell changes under them.
  const paint = useStableCallback((x: number) => {
    place.current = x;
    const dot = elementOf(marker.current);
    const over = elementOf(gone.current);

    if (dot !== undefined) {
      dot.style.transform = `translateX(${x.toFixed(2)}px) translateY(${lineAt(x / width, line).toFixed(2)}px) rotate(${slopeAt(x, width, line).toFixed(2)}deg)`;
    }

    if (over !== undefined) over.style.width = `${String(Math.max(0, x))}px`;

    for (const [element, { x: stop, crowd }] of all.current) {
      element.style.transform = standing(x - stop, crowd);
    }
  });

  const stop = () => {
    clearTimeout(timer.current);

    if (frame.current !== undefined) cancelAnimationFrame(frame.current);

    frame.current = undefined;
    speed.current = 0;
  };

  // Steps the spring itself, because the mouse sets a new target in the middle of the way: what runs
  // then goes on to it, with the marker's speed.
  const go = (to: number, spring: "marker" | "mouse" = "marker") => {
    clearTimeout(timer.current);
    target.current = to;
    pull.current = Springs.springs[spring];

    if (still || place.current === undefined) {
      stop();
      paint(to);

      return;
    }

    if (frame.current !== undefined) return;

    let before: number | undefined;

    const step = (now: number) => {
      const passed = Math.min(longest, now - (before ?? now)) / 1000;
      const goal = target.current ?? to;
      const { stiffness, damping } = pull.current;
      let x = place.current ?? goal;

      before = now;

      for (let part = 0; part < 4; part++) {
        speed.current += ((goal - x) * stiffness - speed.current * damping) * (passed / 4);
        x += speed.current * (passed / 4);
      }

      const there = passed > 0 && Math.abs(goal - x) < 0.3 && Math.abs(speed.current) < 6;

      paint(there ? goal : x);

      if (there) stop();
      else frame.current = requestAnimationFrame(step);
    };

    frame.current = requestAnimationFrame(step);
  };

  // On its way the marker counts as there, so a second quick key goes on from the first.
  const going = () => (frame.current === undefined ? place.current : target.current);

  const enter = (x: number) => {
    const next = partAt(x, ends);

    if (next === part.current) return;

    part.current = next;
    onPart(next);
  };

  const back = useStableCallback(() => {
    away.current = false;
    part.current = undefined;
    onPart(undefined);
    go(rest);
  });

  // React writes the resting place as it draws, so what moves goes back to where it was.
  useLayoutEffect(() => {
    // Without a marker nothing holds it, so the next day's starts at its own now.
    if (bare) {
      away.current = false;
      drag.current = undefined;
    }

    paint(place.current ?? (still ? rest : outside));

    if (!away.current && target.current !== rest) go(rest);
  });

  const add = useStableCallback((element: HTMLElement, x: number, crowd: Crowd) => {
    all.current.set(element, { x, crowd });

    return () => {
      all.current.delete(element);
    };
  });

  const lift = (up: boolean) => {
    const dot = elementOf(marker.current);

    if (dot !== undefined) dot.style.zIndex = up ? "3" : "";
  };

  const end = useStableCallback(() => {
    stop();
    // React may take the effects down and up again, and the marker then sets out anew.
    target.current = undefined;
  });

  useEffect(() => end, [end]);

  const release = ({ nativeEvent }: PointerEvent) => {
    const held = drag.current;

    if (held === undefined || held.pointer !== nativeEvent.pointerId) return;

    drag.current = undefined;

    // A mouse that still lies on a wide wave holds the marker, and leaving takes it back.
    if (held.gap !== undefined && !(hovers && nativeEvent.pointerType === "mouse")) {
      timer.current = setTimeout(back, stays);
    }
  };

  return {
    wave,
    marker,
    gone,
    riders: { rest, width, swell, add },
    handlers: {
      onPointerDown: ({ nativeEvent: event }: PointerEvent) => {
        if (event.button !== 0 || drag.current?.gap !== undefined) return;

        drag.current = {
          pointer: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          gap: undefined,
          captured: false,
          zoom: zoomOf(elementOf(wave.current) ?? null),
        };
      },
      onPointerMove: (moved: PointerEvent) => {
        const { nativeEvent: event } = moved;
        const held = drag.current;
        const element = elementOf(wave.current);

        if (
          hovers &&
          held === undefined &&
          event.pointerType === "mouse" &&
          element !== undefined
        ) {
          const x = along(moved, element, 1);

          away.current = true;
          go(within(x, from, to), "mouse");
          enter(within(x, from, to));

          return;
        }

        if (held === undefined || held.pointer !== event.pointerId || element === undefined) return;

        // The mouse let go where the wave didn't hear it.
        if (event.buttons === 0) {
          release(moved);

          return;
        }

        const x = along(moved, element, held.zoom);

        if (held.gap === undefined) {
          const dx = event.clientX - held.x;
          const dy = event.clientY - held.y;

          if (Math.hypot(dx, dy) < grip) return;

          if (Math.abs(dy) > Math.abs(dx)) {
            drag.current = undefined;

            return;
          }

          stop();
          away.current = true;
          part.current = partAt(place.current ?? rest, ends);
          held.gap = (place.current ?? rest) - x;
          held.captured = isOwn(moved, element);
          // The browser then sends the click to the wave, and none to the lesson under the pointer.
          element.setPointerCapture(event.pointerId);
          // React Native for the web ends a press once what holds it scrolls, and a drag is no press.
          element.dispatchEvent(new Event("scroll"));
          onTake(part.current);
        } else if (!held.captured && isOwn(moved, element)) {
          held.captured = true;
          held.gap = (place.current ?? rest) - x;
        }

        // The marker comes to the pointer over the first moves.
        held.gap *= 0.75;

        const next = within(x + held.gap, from, to);

        paint(next);
        enter(next);
      },
      onPointerUp: release,
      onPointerCancel: release,
      onPointerLeave: ({ nativeEvent }: PointerEvent) => {
        if (hovers && nativeEvent.pointerType === "mouse" && drag.current === undefined) back();
      },
    },
    keys: {
      onKeyDown: (event: {
        readonly nativeEvent: { readonly key: string };
        readonly preventDefault: () => void;
      }) => {
        const step = steps.get(event.nativeEvent.key);

        if (step === undefined) return;

        event.preventDefault();

        const next = nextStop(going() ?? rest, stops, ends, step);

        if (next === undefined) return;

        away.current = true;
        go(next);
        enter(next);
      },
      // Over the stickers while it has the focus, so its ring shows.
      onFocus: () => lift(true),
      // The marker stays where the keys brought it until the student leaves it.
      onBlur: () => {
        lift(false);

        // A press that is no drag yet took the focus away, and its release starts no way back.
        if (away.current && drag.current?.gap === undefined) back();
      },
    },
  };
}

const steps = new Map<string, 1 | -1>([
  ["ArrowRight", 1],
  ["ArrowUp", 1],
  ["ArrowLeft", -1],
  ["ArrowDown", -1],
]);

/** The ref of a `Rider`, which then moves with the marker. */
export function useRider(riders: Riders | undefined, x: number, crowd: Crowd) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const { size, rest, grown, near, push, most, clear } = crowd;
  const add = riders?.add;

  // Before the trail's own layout effect, which paints every rider: children's effects run first.
  useLayoutEffect(() => {
    const element = elementOf(ref.current);

    if (element === undefined || add === undefined) return;

    return add(element, x, { size, rest, grown, near, push, most, clear });
  }, [add, x, size, rest, grown, near, push, most, clear]);

  return ref;
}
