/// <reference lib="dom" />
import { Springs } from "@stu/ui/Springs";
import { useArrived } from "@stu/ui/useArrived";
import { useDrag } from "@stu/ui/useDrag";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { type ComponentRef, useEffect, useRef } from "react";
import { StyleSheet, type View } from "react-native";

import { useWhen } from "./useWhen.ts";

/** A sheet closes after this share of its height, counting this many seconds of the finger's speed. */
const closes = { after: 0.38, ahead: 0.12 };

/** Pulled up, it follows at an eighth: there is nothing above it. */
const upwards = 0.12;

/** Milliseconds until the sheet is out of the window. Its spring only settles after that. */
const gone = 260;

/** A click beside the sheet counts from here on, in ms: the second one of a double click opened it. */
const settled = 300;

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

/**
 * How a sheet of ours moves on the web: it springs up from below, or fades in where it is a `dialog`,
 * follows a finger that takes it by `grab`, and goes the same way before `onClose`. It writes a drag's
 * styles itself, so that draws nothing again. `dim` is the view that darkens the page.
 */
export function useSheetMotion({
  closing = false,
  dialog,
  takes = () => true,
  onLeave,
  onClose,
}: {
  readonly closing?: boolean;
  readonly dialog: boolean;
  /** Whether a drag that went `by` points moves the sheet, and not what is in it. */
  readonly takes?: (by: number) => boolean;
  /** It leaves from where it is now, as fast as the finger moved it, in points a second. */
  readonly onLeave?: (speed: number) => void;
  readonly onClose: () => void;
}) {
  const up = useArrived(true);
  const opened = useRef(0);
  const sheet = useRef<ComponentRef<typeof View>>(null);
  const dim = useRef<ComponentRef<typeof View>>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const still = useReducedMotion();

  useEffect(() => {
    opened.current = performance.now();

    // The browser's own way back may be faster, and must not go back twice.
    return () => clearTimeout(leaving.current);
  }, []);

  /** `y` below its place, by `spring` with the finger's `speed`, or at once. */
  const place = (y: number, spring?: Springs.SpringName, speed = 0) => {
    const element = elementOf(sheet.current);

    if (element === undefined) return;

    const { transitionDuration, transitionTimingFunction } =
      spring === undefined || still
        ? { transitionDuration: "0ms", transitionTimingFunction: "linear" }
        : Springs.css(spring, speed);

    Object.assign(element.style, {
      transition: `transform ${transitionDuration} ${transitionTimingFunction}`,
      transform: `translateY(${String(y)}px)`,
    });
    Object.assign(elementOf(dim.current)?.style ?? {}, {
      transition: `opacity ${spring === undefined || still ? "0ms" : "200ms"}`,
      opacity: String(1 - Math.min(1, Math.max(0, y) / element.offsetHeight)),
    });
  };

  const leave = (by = 0, speed = 0) => {
    if (leaving.current !== undefined) return;

    onLeave?.(speed);

    if (dialog) {
      for (const view of [sheet, dim]) {
        Object.assign(elementOf(view.current)?.style ?? {}, {
          transition: `opacity ${still ? "0ms" : "200ms"}`,
          opacity: "0",
        });
      }
    } else {
      const height = elementOf(sheet.current)?.offsetHeight ?? 0;

      place(height * 1.1, "sheetClose", speed / Math.max(1, height - by));
    }

    leaving.current = setTimeout(onClose, still ? 0 : gone);
  };

  useWhen(closing, leave);

  const { handlers } = useDrag({
    axis: "y",
    onTake: (by) => (takes(by) ? elementOf(sheet.current) : undefined),
    onMove: (by) => {
      if (leaving.current === undefined) place(by > 0 ? by : by * upwards);
    },
    onRelease: ({ by, speed, cancelled }) => {
      const height = elementOf(sheet.current)?.offsetHeight ?? 0;

      if (leaving.current !== undefined) return;

      if (!cancelled && by + speed * closes.ahead > height * closes.after) leave(by, speed);
      else place(0, "sheetOpen");
    },
  });

  const { onPointerDown, ...follow } = handlers;

  return {
    sheet,
    dim,
    looks: {
      sheet: [
        still ? null : dialog ? styles.fades : styles.rises,
        up ? null : dialog ? styles.faded : styles.sunk,
      ],
      dim: [still ? null : styles.fades, up ? null : styles.faded],
    },
    follow,
    // Only starts it: a quick finger has left a strip before the drag takes hold.
    grab: { onPointerDown },
    leave: () => leave(),
    leaveBeside: () => {
      if (performance.now() - opened.current > settled) leave();
    },
  };
}

const styles = StyleSheet.create({
  rises: { transitionProperty: "transform", ...Springs.css("sheetOpen") },
  sunk: { transform: [{ translateY: "110%" }] },
  fades: { transitionProperty: "opacity", transitionDuration: "200ms" },
  faded: { opacity: 0 },
});
