/// <reference lib="dom" />
import { Springs } from "@stu/ui/Springs";
import { useDrag } from "@stu/ui/useDrag";
import { type ComponentRef, useRef } from "react";
import type { View } from "react-native";

/** A sheet closes after this share of its height, counting this many seconds of the finger's speed. */
const closes = { after: 0.38, ahead: 0.12 };

/** Pulled up, it follows at an eighth: there is nothing above it. */
const upwards = 0.12;

const back = Springs.css("sheetOpen");

const elementOf = (view: ComponentRef<typeof View> | null) =>
  view instanceof HTMLElement ? view : undefined;

/**
 * The finger on a fitted sheet's top on the web: the sheet follows it, and closes or springs back once
 * it lets go. It writes the transform itself, so a drag draws nothing again. Pass `sheet` and
 * `follow` to the sheet, `dim` to the view that darkens the page, and `grab` to the strip it is taken by.
 */
export function useSheetMotion(onClose: () => void) {
  const sheet = useRef<ComponentRef<typeof View>>(null);
  const dim = useRef<ComponentRef<typeof View>>(null);

  const place = (y: number, transition: string) => {
    const element = elementOf(sheet.current);

    if (element === undefined) return;

    // Back in its place it has no transform of its own, so the way it leaves by still applies.
    Object.assign(element.style, {
      transition,
      transform: y === 0 ? "" : `translateY(${String(y)}px)`,
    });
    Object.assign(elementOf(dim.current)?.style ?? {}, {
      transition: transition === "none" ? "none" : "opacity 200ms",
      opacity: y === 0 ? "" : String(1 - Math.min(1, Math.max(0, y) / element.offsetHeight)),
    });
  };

  const { onPointerDown, ...follow } = useDrag({
    axis: "y",
    onTake: () => elementOf(sheet.current),
    onMove: (by) => place(by > 0 ? by : by * upwards, "none"),
    onRelease: ({ by, speed, cancelled }) => {
      const height = elementOf(sheet.current)?.offsetHeight ?? 0;

      if (!cancelled && by + speed * closes.ahead > height * closes.after) {
        const out = Springs.css("sheetClose", speed / Math.max(1, height - by));

        place(height * 1.1, `transform ${out.transitionDuration} ${out.transitionTimingFunction}`);
        onClose();
      } else {
        place(0, `transform ${back.transitionDuration} ${back.transitionTimingFunction}`);
      }
    },
  });

  // The strip only starts it: a quick finger has left it before the drag takes hold.
  return { sheet, dim, follow, grab: { onPointerDown } };
}
