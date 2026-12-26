/// <reference lib="dom" />
import { type ComponentRef, useEffect, useLayoutEffect, useRef } from "react";
import { type PointerEvent, useWindowDimensions, type View } from "react-native";

import { larger, largest, type LightboxProps, placed, reach, released, within } from "./lifting.ts";
import { grip } from "./paging.ts";
import { Springs } from "./Springs.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useStableCallback } from "./useStableCallback.ts";

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

/** Milliseconds until a picture that goes down is in its place. Its spring settles after that. */
const down = 300;

/** Two taps within this many milliseconds enlarge the picture. */
const double = 340;

interface Held {
  /** The fingers on it, by pointer, where each is now. */
  readonly fingers: Map<number, { x: number; y: number }>;
  /** Where the hold began, from which the picture is moved: its place, and the fingers' middle. */
  from: { x: number; y: number; z: number; at: { x: number; y: number }; apart: number };
  moved: boolean;
  last: { y: number; time: number };
  speed: number;
}

/**
 * Moves a lifted picture on the web: it flies from its place to the middle, follows one finger or
 * two, and goes back. It writes the styles itself, so a drag draws nothing again.
 */
export function useLightbox({
  pictures,
  index,
  insets,
  from,
  large,
  leaving,
  onTurn,
  onLarge,
  onPutDown,
  onGone,
}: LightboxProps) {
  const frame = useRef<ComponentRef<typeof View>>(null);
  const dim = useRef<ComponentRef<typeof View>>(null);
  const over = useRef<ComponentRef<typeof View>>(null);
  const still = useReducedMotion();
  // oxlint-disable-next-line studienbuch/no-window-width -- a photo in the hand covers the whole window.
  const window = useWindowDimensions();
  const place = useRef({ x: 0, y: 0, z: 1 });
  const held = useRef<Held>(undefined);
  const tapped = useRef({ time: 0, x: 0, y: 0 });
  /** Which side the next picture comes in from, after a turn. */
  const side = useRef(0);
  const up = useRef(false);
  const picture = pictures[index];
  const id = picture?.id;
  const width = picture?.width ?? 1;
  const height = picture?.height ?? 1;
  const target = placed({ width, height }, window, insets);

  const has = { previous: index > 0, next: index < pictures.length - 1 };

  const transition = (spring: Springs.SpringName | undefined, properties: string) => {
    if (spring === undefined || still) return "none";
    const { transitionDuration, transitionTimingFunction } = Springs.css(spring);

    return properties
      .split(" ")
      .map((property) => `${property} ${transitionDuration} ${transitionTimingFunction}`)
      .join(", ");
  };

  const fade = (backdrop: number, bars: number, spring?: Springs.SpringName) => {
    const how = spring === undefined || still ? "none" : "opacity 200ms";
    Object.assign(elementOf(dim.current)?.style ?? {}, { transition: how, opacity: backdrop });
    Object.assign(elementOf(over.current)?.style ?? {}, { transition: how, opacity: bars });
  };

  /** Puts the picture at `place`, over where it lies whole. */
  const move = (spring?: Springs.SpringName) => {
    const { x, y, z } = place.current;
    const { left, top, width: wide, height: high } = target;
    const away = z === 1 ? Math.abs(y) : 0;

    Object.assign(elementOf(frame.current)?.style ?? {}, {
      transition: transition(spring, "left top width height transform border-width"),
      left: `${String(left)}px`,
      top: `${String(top)}px`,
      width: `${String(wide)}px`,
      height: `${String(high)}px`,
      opacity: "1",
      borderWidth: "0px",
      transform: `translate(${String(x)}px, ${String(y)}px) scale(${String(z)}) rotate(${String(z === 1 ? x * 0.01 : 0)}deg)`,
    });
    fade(Math.max(0, 1 - away / 360), Math.max(0, 1 - away / 120), spring);
  };

  const lie = async (shown: string | undefined, spring?: Springs.SpringName) => {
    const print = shown === undefined ? undefined : await from(shown);
    const element = elementOf(frame.current);

    if (element === undefined || print === undefined) return;
    Object.assign(element.style, {
      transition: transition(spring, "left top width height transform border-width"),
      left: `${String(print.left)}px`,
      top: `${String(print.top)}px`,
      width: `${String(print.width)}px`,
      height: `${String(print.height)}px`,
      borderWidth: "6px",
      borderStyle: "solid",
      transform: "none",
      opacity: "1",
    });
  };

  // Its first place is the print's, and it flies up from there. After a turn it comes in from the side.
  const arrive = useStableCallback(async (shown: string | undefined) => {
    if (side.current === 0) {
      await lie(shown);
    } else {
      place.current = { x: side.current * window.width, y: 0, z: 1 };
      move();
    }

    // Drawn at its start once, or the browser would see only the end.
    elementOf(frame.current)?.getBoundingClientRect();
    place.current = { x: 0, y: 0, z: 1 };
    move(side.current === 0 ? "photoUp" : "photoMove");
    side.current = 0;
    up.current = true;
  });

  useLayoutEffect(() => void arrive(id), [id, arrive]);

  const resized = useStableCallback((_window: Pick<typeof window, "width" | "height">) => {
    if (up.current && leaving === undefined) move();
  });

  useEffect(
    () => resized({ width: window.width, height: window.height }),
    [window.width, window.height, resized],
  );

  /** Back over the window's edges, where it is larger than the window. */
  const bound = () => {
    const { x, y, z } = place.current;

    place.current = {
      x: within(x, reach(target.width, z, window.width)),
      y: within(y, reach(target.height, z, window.height)),
      z,
    };
  };

  // The buttons enlarge around the middle, two taps around the finger.
  const zoom = useStableCallback((enlarged: boolean) => {
    if (leaving !== undefined) return;

    if (!enlarged) {
      if (place.current.z === 1) return;
      place.current = { x: 0, y: 0, z: 1 };
    } else if (place.current.z === 1) {
      const { x, y } = tapped.current;

      place.current = { x: x * (larger - 1), y: y * (larger - 1), z: larger };
      bound();
    }

    tapped.current = { time: 0, x: 0, y: 0 };
    move("photoMove");
  });

  useEffect(() => zoom(large), [large, zoom]);

  const leave = useStableCallback((how: LightboxProps["leaving"]) => {
    if (how === undefined) return undefined;
    fade(0, 0, "photoDown");

    // One that falls away says itself when it is gone.
    if (how === "away") return undefined;
    void lie(id, "photoDown");
    const timer = setTimeout(onGone, still ? 0 : down);

    return () => clearTimeout(timer);
  });

  useEffect(() => leave(leaving), [leaving, leave]);

  /** The middle of the fingers, and how far they are apart. */
  const spread = (fingers: Held["fingers"]) => {
    const all = [...fingers.values()];
    const [a = { x: 0, y: 0 }, b = a] = all;

    return {
      at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
      apart: all.length < 2 ? 0 : Math.hypot(a.x - b.x, a.y - b.y),
    };
  };

  const hold = (fingers: Held["fingers"], moved: boolean, time: number) => {
    const { at, apart } = spread(fingers);

    held.current = {
      fingers,
      from: { ...place.current, at, apart },
      moved,
      last: { y: at.y, time },
      speed: 0,
    };
  };

  const turn = (to: -1 | 1) => {
    side.current = to;
    place.current = { x: -to * window.width, y: 0, z: 1 };
    move("photoMove");
    setTimeout(() => onTurn(index + to), still ? 0 : 150);
  };

  const handlers = {
    onPointerDown: ({ nativeEvent: event, timeStamp }: PointerEvent) => {
      const picked = elementOf(frame.current);

      if (event.button !== 0 || leaving !== undefined || picked === undefined) return;
      picked.setPointerCapture(event.pointerId);
      const fingers = held.current?.fingers ?? new Map<number, { x: number; y: number }>();
      fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      hold(fingers, held.current?.moved ?? false, timeStamp);
    },
    onPointerMove: ({ nativeEvent: event, timeStamp }: PointerEvent) => {
      const now = held.current;

      if (now === undefined || !now.fingers.has(event.pointerId)) return;
      now.fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      const { at, apart } = spread(now.fingers);
      const [dx, dy] = [at.x - now.from.at.x, at.y - now.from.at.y];

      if (!now.moved && now.fingers.size === 1 && Math.hypot(dx, dy) < grip) return;
      now.moved = true;
      const passed = Math.max(1, timeStamp - now.last.time) / 1000;
      now.speed = 0.6 * now.speed + (0.4 * (at.y - now.last.y)) / passed;
      now.last = { y: at.y, time: timeStamp };

      const z =
        now.from.apart === 0
          ? now.from.z
          : Math.min(largest, Math.max(1, (now.from.z * apart) / now.from.apart));

      const across = z === 1 && Math.abs(dx) > Math.abs(dy) && pictures.length > 1;

      place.current = {
        x: now.from.x + dx * (z === 1 && !across ? 0.5 : 1),
        y: across ? 0 : now.from.y + dy,
        z,
      };
      move();
    },
    onPointerUp: ({ nativeEvent: event, timeStamp }: PointerEvent) => {
      const now = held.current;

      if (now === undefined || !now.fingers.delete(event.pointerId)) return;

      // One finger of two let go: the other goes on from here.
      if (now.fingers.size > 0) {
        hold(now.fingers, true, timeStamp);

        return;
      }

      held.current = undefined;

      if (!now.moved) {
        const twice = timeStamp - tapped.current.time < double;

        tapped.current = {
          time: twice ? 0 : timeStamp,
          x: target.left + target.width / 2 - event.clientX,
          y: target.top + target.height / 2 - event.clientY,
        };

        if (twice) onLarge(!large);

        return;
      }

      if (place.current.z > 1) {
        bound();
        move("photoMove");
        onLarge(true);

        return;
      }

      onLarge(false);
      const release = released({ ...place.current, speed: now.speed }, has);

      if (release === "down") onPutDown();
      else if (release === "stays") {
        place.current = { x: 0, y: 0, z: 1 };
        move("photoMove");
      } else turn(release === "next" ? 1 : -1);
    },
    onPointerCancel: () => {
      held.current = undefined;
      place.current = place.current.z > 1 ? place.current : { x: 0, y: 0, z: 1 };
      move("photoMove");
    },
  };

  /** The arrows do what a finger does: they turn, and move an enlarged picture. */
  const onKeyDown = ({
    nativeEvent: { key },
  }: {
    readonly nativeEvent: { readonly key: string };
  }) => {
    const step = { ArrowLeft: [1, 0], ArrowRight: [-1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[
      key
    ];

    if (step === undefined || leaving !== undefined) return;
    const [x = 0, y = 0] = step;

    if (place.current.z > 1) {
      place.current = {
        ...place.current,
        x: place.current.x + x * 80,
        y: place.current.y + y * 80,
      };
      bound();
      move("photoMove");
    } else if (x === -1 && has.next) turn(1);
    else if (x === 1 && has.previous) turn(-1);
  };

  return { frame, dim, over, onKeyDown, handlers };
}
