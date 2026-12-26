import { useEffect, useRef } from "react";
import { makeMutable, useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import type { FlierProps } from "./Flier.tsx";
import { Flight } from "./Flight.ts";
import { Springs } from "./Springs.ts";
import { useStableCallback } from "./useStableCallback.ts";

// Taken out of its module, which a worklet can't carry over to the UI thread, as it holds itself.
const { lean } = Flight;

// Reanimated's own mass is 4.
const stickerOut = { ...Springs.springs.stickerOut, mass: 1 };
const stickerBack = { ...Springs.springs.stickerBack, mass: 1 };

/**
 * 1 while the sticker is in the air, 0 while the sheet shows it. One value for `Flier` and `Landed`,
 * so that they change places in one frame, together with where the sticker is.
 */
const up = makeMutable(1);

/** Moves `Flier`'s sticker on the UI thread, and says when it landed in the sheet or came home. */
export function useFlier({ state, size, quiet = 1, onEvent }: FlierProps) {
  const { from } = state.trip;
  const x = useSharedValue(from.x);
  const y = useSharedValue(from.y);
  const wide = useSharedValue(from.size);
  // How far it is from its place, 0 there and 1 in the sheet.
  const way = useSharedValue(0);
  const tell = useStableCallback(onEvent);
  const landed = useRef(false);

  // A sheet that another one replaces ends the trip in the sheet. The next one starts in the air again.
  useEffect(() => () => up.set(1), []);

  useEffect(() => {
    if (state.at === "sheet") {
      landed.current = true;
      up.set(0);
    }

    if (state.at === "out") up.set(1);

    if (state.at === "out" && state.to !== undefined) {
      const { to } = state;

      x.set(withSpring(to.x, stickerOut));
      y.set(withSpring(to.y, stickerOut));
      way.set(withSpring(1, stickerOut));
      wide.set(
        withSpring(to.size, stickerOut, (finished) => {
          "worklet";

          if (finished === true) scheduleOnRN(tell, { is: "landed" });
        }),
      );
    }

    if (state.at !== "back") return;

    const { from: left, to, speed } = state;

    // From mid-air it turns round where it is.
    if (landed.current) {
      up.set(1);
      x.set(left.x);
      y.set(left.y);
      wide.set(left.size);
    }

    x.set(withSpring(to.x, stickerBack));
    y.set(withSpring(to.y, { ...stickerBack, velocity: speed }));
    way.set(withSpring(0, stickerBack));
    wide.set(withSpring(to.size, stickerBack));

    // By the clock, so nothing that stops the springs can leave its place empty.
    const timer = setTimeout(() => tell({ is: "arrived" }), Springs.takes("stickerBack"));

    return () => clearTimeout(timer);
  }, [state, x, y, wide, way, tell]);

  return useAnimatedStyle(() => ({
    opacity: up.get() * (quiet + (1 - quiet) * Math.min(1, Math.max(0, way.get()))),
    transform: [
      { translateX: x.get() },
      { translateY: y.get() },
      { scale: wide.get() / size },
      { rotate: `${String(lean(way.get()))}deg` },
    ],
  }));
}

/** The look of a sheet's sticker, which hides while one that `flies` to it is in the air. */
export function useLanded(flies: boolean) {
  return useAnimatedStyle(() => ({ opacity: flies ? 1 - up.get() : 1 }), [flies]);
}
