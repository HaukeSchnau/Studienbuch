/// <reference lib="dom" />
import { Springs } from "@stu/ui/Springs";
import { useDrag } from "@stu/ui/useDrag";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { type ComponentRef, useEffect, useRef } from "react";
import type { View } from "react-native";

import { useWhen } from "./useWhen.ts";

/** A sheet closes after this share of its height, counting this many seconds of the finger's speed. */
const closes = { after: 0.38, ahead: 0.12 };

/** Pulled up, it follows at an eighth: there is nothing above it. */
const upwards = 0.12;

/** Milliseconds until the sheet is out of the window. Its spring only settles after that. */
const gone = 260;

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

/**
 * How a fitted sheet moves on the web. It follows the finger on its top, and `leave` lets it slide out,
 * or fade where it is a dialog, before `onClose`; `closing` does the same. It writes the styles itself,
 * so a drag draws nothing again. Pass `sheet` and `follow` to the sheet, `dim` to the view that darkens
 * the page, and `grab` to the strip it is taken by.
 */
export function useSheetMotion({
  closing,
  dialog,
  onClose,
}: {
  readonly closing: boolean;
  readonly dialog: boolean;
  readonly onClose: () => void;
}) {
  const sheet = useRef<ComponentRef<typeof View>>(null);
  const dim = useRef<ComponentRef<typeof View>>(null);
  const leaving = useRef<ReturnType<typeof setTimeout>>(undefined);
  const still = useReducedMotion();

  // The browser's own way back may be faster, and must not go back twice.
  useEffect(() => () => clearTimeout(leaving.current), []);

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
    onTake: () => elementOf(sheet.current),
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

  // The strip only starts it: a quick finger has left it before the drag takes hold.
  return { sheet, dim, follow, grab: { onPointerDown }, leave: () => leave() };
}
