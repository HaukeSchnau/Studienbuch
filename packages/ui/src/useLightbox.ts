import { useEffect } from "react";
import {
  usePanGesture,
  usePinchGesture,
  useSimultaneousGestures,
  useTapGesture,
} from "react-native-gesture-handler";
import { useAnimatedStyle, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";

import { larger, largest, type LightboxProps, placed, reach, released, within } from "./lifting.ts";
import { useLayout } from "./useLayout.ts";
import { useReducedMotion } from "./useReducedMotion.ts";
import { useSpring } from "./useSpring.ts";
import { useStableCallback } from "./useStableCallback.ts";

/** Milliseconds until a picture that goes down is in its place. Its spring settles after that. */
const down = 300;

/** Moves a lifted picture on the phones: the gestures, and the styles of the picture and its room. */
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
  const { layout, onLayout } = useLayout();
  const spring = useSpring();
  const still = useReducedMotion();
  const room = { width: layout?.width ?? 1, height: layout?.height ?? 1 };
  const picture = pictures[index];
  const target = placed(picture ?? { width: 1, height: 1 }, room, insets);
  const has = { previous: index > 0, next: index < pictures.length - 1 };

  /** From the print's place to the middle, 0 to 1. */
  const up = useSharedValue(0);
  const print = useSharedValue(target);
  const seen = useSharedValue(false);
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  const z = useSharedValue(1);
  /** Where the finger took it. */
  const start = useSharedValue({ x: 0, y: 0, z: 1 });
  const pinched = useSharedValue(false);
  /** Which side the next picture comes in from, after a turn. */
  const side = useSharedValue(0);

  const settle = (to: { readonly x: number; readonly y: number; readonly z: number }) => {
    "worklet";

    x.set(spring("photoMove", to.x));
    y.set(spring("photoMove", to.y));
    z.set(spring("photoMove", to.z));
  };

  /** Back over the window's edges, where it is larger than the window. */
  const bound = (scale: number) => {
    "worklet";

    settle({
      x: within(x.get(), reach(target.width, scale, room.width)),
      y: within(y.get(), reach(target.height, scale, room.height)),
      z: scale,
    });
  };

  const arrive = useStableCallback(async (id: string) => {
    if (side.get() !== 0) {
      x.set(side.get() * room.width);
      y.set(0);
      side.set(0);
      x.set(spring("photoMove", 0));

      return;
    }

    const box = await from(id);

    if (box !== undefined) print.set(box);
    seen.set(true);
    up.set(spring("photoUp", 1));
  });

  const ready = layout !== undefined;
  const id = picture?.id;

  useEffect(() => {
    if (ready && id !== undefined) void arrive(id);
  }, [id, ready, arrive]);

  const zoom = useStableCallback((enlarged: boolean) => {
    if (enlarged && z.get() === 1) settle({ x: x.get(), y: y.get(), z: larger });
    else if (!enlarged && z.get() !== 1) settle({ x: 0, y: 0, z: 1 });
  });

  useEffect(() => zoom(large), [large, zoom]);

  const leave = useStableCallback((how: LightboxProps["leaving"]) => {
    if (how !== "down" || id === undefined) return undefined;

    void from(id).then((box) => {
      if (box !== undefined) print.set(box);
      up.set(spring("photoDown", 0));
      settle({ x: 0, y: 0, z: 1 });
    });

    const timer = setTimeout(onGone, still ? 0 : down);

    return () => clearTimeout(timer);
  });

  useEffect(() => leave(leaving), [leaving, leave]);

  const turn = (to: -1 | 1) => {
    side.set(to);
    setTimeout(() => onTurn(index + to), still ? 0 : 150);
  };

  const pan = usePanGesture({
    enabled: leaving === undefined,
    maxPointers: 2,
    onActivate: () => {
      "worklet";

      start.set({ x: x.get(), y: y.get(), z: z.get() });
      pinched.set(false);
    },
    onUpdate: ({ translationX, translationY }) => {
      "worklet";

      const { x: left, y: top } = start.get();
      const whole = z.get() === 1;

      const across =
        whole && pictures.length > 1 && Math.abs(translationX) > Math.abs(translationY);

      x.set(left + translationX * (whole && !across ? 0.5 : 1));
      y.set(across ? 0 : top + translationY);
    },
    onDeactivate: ({ velocityY, canceled }) => {
      "worklet";

      if (z.get() > 1) {
        bound(z.get());

        return;
      }

      const release =
        canceled || pinched.get()
          ? "stays"
          : released({ x: x.get(), y: y.get(), speed: velocityY }, has);

      if (release === "down") scheduleOnRN(onPutDown);
      else if (release === "stays") settle({ x: 0, y: 0, z: 1 });
      else {
        const to = release === "next" ? 1 : -1;

        x.set(spring("photoMove", -to * room.width));
        scheduleOnRN(turn, to);
      }
    },
  });

  const pinch = usePinchGesture({
    enabled: leaving === undefined,
    onActivate: () => {
      "worklet";

      start.set({ ...start.get(), z: z.get() });
      pinched.set(true);
    },
    onUpdate: ({ scale }) => {
      "worklet";

      z.set(Math.min(largest, Math.max(1, start.get().z * scale)));
    },
    onDeactivate: () => {
      "worklet";

      // As good as its own size, which a finger never meets exactly.
      const whole = z.get() < 1.05;

      if (whole) settle({ x: 0, y: 0, z: 1 });
      else bound(z.get());
      scheduleOnRN(onLarge, !whole);
    },
  });

  const twice = useTapGesture({
    enabled: leaving === undefined,
    numberOfTaps: 2,
    onActivate: (event) => {
      "worklet";

      if (!large) {
        const most = reach(target.width, larger, room.width);
        const high = reach(target.height, larger, room.height);

        x.set(spring("photoMove", within((target.width / 2 - event.x) * (larger - 1), most)));
        y.set(spring("photoMove", within((target.height / 2 - event.y) * (larger - 1), high)));
        z.set(spring("photoMove", larger));
      }

      scheduleOnRN(onLarge, !large);
    },
  });

  return {
    onLayout,
    gesture: useSimultaneousGestures(pan, pinch, twice),
    frame: useAnimatedStyle(() => {
      const box = print.get();
      const share = up.get();
      const mix = (a: number, b: number) => a + (b - a) * share;
      const whole = z.get() === 1;

      return {
        opacity: seen.get() ? 1 : 0,
        left: mix(box.left, target.left),
        top: mix(box.top, target.top),
        width: mix(box.width, target.width),
        height: mix(box.height, target.height),
        borderWidth: 6 * (1 - Math.min(1, Math.max(0, share))),
        transform: [
          { translateX: x.get() },
          { translateY: y.get() },
          { scale: z.get() },
          { rotate: `${String(whole ? x.get() * 0.01 : 0)}deg` },
        ],
      };
    }),
    dim: useAnimatedStyle(() => ({
      opacity:
        Math.min(1, Math.max(0, up.get())) *
        (z.get() === 1 ? Math.max(0, 1 - Math.abs(y.get()) / 360) : 1),
    })),
    over: useAnimatedStyle(() => ({
      opacity:
        Math.min(1, Math.max(0, up.get())) *
        (z.get() === 1 ? Math.max(0, 1 - Math.abs(y.get()) / 120) : 1),
    })),
  };
}
