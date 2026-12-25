/// <reference lib="dom" />
import { type ComponentRef, useLayoutEffect, useRef } from "react";
import type { View } from "react-native";

import type { FlierProps } from "./Flier.tsx";
import { Flight } from "./Flight.ts";
import { Springs } from "./Springs.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** One keyframe per frame at 60 Hz. */
const frame = 1000 / 60;

/** How the sticker looks on its way: drawn `size` points large, and `quiet` strong in its place. */
interface Looks {
  readonly size: number;
  readonly quiet: number;
}

/** Where the sticker sets out. In mid-air it leans by some degrees and has some of its strength. */
interface Start extends Flight.Spot {
  readonly lean?: number;
  readonly opacity?: number;
}

/** How a sticker that is drawn `size` points large stands now, also while the browser moves it. */
const standing = (sticker: HTMLElement, size: number): Start => {
  const { transform, opacity } = getComputedStyle(sticker);
  const { a, b, e, f } = new DOMMatrix(transform);

  return {
    x: e,
    y: f,
    size: Math.hypot(a, b) * size,
    lean: (Math.atan2(b, a) * 180) / Math.PI,
    opacity: Number(opacity),
  };
};

/** Its way from one spot to another, as keyframes. `speed` is how fast it starts out down the screen. */
const frames = (
  from: Start,
  to: Flight.Spot,
  name: "stickerOut" | "stickerBack",
  { size, quiet }: Looks,
  speed: number,
): Array<Keyframe> =>
  Array.from({ length: Math.ceil(Springs.takes(name) / frame) + 1 }, (_, index) => {
    const position = (start = 0) =>
      Springs.position(Springs.springs[name], (index * frame) / 1000, start);

    const done = position();
    const falls = position(to.y === from.y ? 0 : speed / (to.y - from.y));
    const along = (start: number, end: number, part = done) => start + (end - start) * part;
    const way = name === "stickerOut" ? done : 1 - done;
    const shown = along(quiet, 1, Math.min(1, Math.max(0, way)));
    // What it set out with goes as the new way takes over.
    const left = Math.max(0, 1 - done);

    const more =
      from.opacity === undefined ? 0 : from.opacity - (name === "stickerOut" ? quiet : 1);

    const place = [
      `translate(${String(along(from.x, to.x))}px, ${String(along(from.y, to.y, falls))}px)`,
      `scale(${String(along(from.size, to.size) / size)})`,
      `rotate(${String(Flight.lean(way) + (from.lean ?? 0) * left)}deg)`,
    ];

    return {
      transform: place.join(" "),
      opacity: shown + more * left,
    };
  });

/** useFlier.ts on the web: the ref of the flying sticker, which the browser moves. */
export function useFlier({ state, size, quiet = 1, onEvent }: FlierProps) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const landed = useRef(false);
  const flies = useRef(false);
  const tell = useStableCallback(onEvent);

  useLayoutEffect(() => {
    const sticker: unknown = ref.current;

    if (!(sticker instanceof HTMLElement)) return;

    if (state.at === "sheet") {
      landed.current = true;

      // An animation's last frame would keep it in sight over the sheet.
      for (const animation of sticker.getAnimations()) animation.cancel();

      return;
    }

    const fly = (from: Start, to: Flight.Spot, name: "stickerOut" | "stickerBack", speed = 0) => {
      const duration = Springs.takes(name);

      sticker.animate(frames(from, to, name, { size, quiet }, speed), {
        duration,
        fill: "forwards",
      });

      // By the clock, so nothing that stops the animation can leave its place empty.
      const timer = setTimeout(
        () => tell({ is: name === "stickerOut" ? "landed" : "arrived" }),
        duration,
      );

      return () => clearTimeout(timer);
    };

    if (state.at === "out") {
      if (state.to === undefined) return;

      // A sheet that grows on its way up takes the sticker to its new place from mid-air.
      const from = flies.current ? standing(sticker, size) : state.trip.from;

      flies.current = true;

      return fly(from, state.to, "stickerOut");
    }

    if (state.at !== "back") return;

    return fly(
      landed.current ? state.from : standing(sticker, size),
      state.to,
      "stickerBack",
      state.speed,
    );
  }, [state, size, quiet, tell]);

  return ref;
}
