import type { Flight } from "@stu/ui/Flight";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { useNavigation, usePreventRemove } from "expo-router";
import { useEffect, useRef } from "react";
import {
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  Platform,
  useWindowDimensions,
} from "react-native";
import { initialWindowMetrics, useSafeAreaFrame } from "react-native-safe-area-context";
import { useTransitionProgress } from "react-native-screens";

import type { HeadedSheetProps } from "./HeadedSheet.tsx";

/**
 * iOS 26 and later draw a sheet that isn't full height smaller than it is laid out, so that this much
 * of the page shows left, right and below. No layout or measurement tells, so this is measured from
 * the screen.
 */
const margin = Platform.OS === "ios" && Number.parseInt(Platform.Version, 10) >= 26 ? 8 : 0;

/** What iOS adds to the sheet below its content. The insets inside a tab count the tab bar too. */
export const below = Platform.OS === "ios" ? (initialWindowMetrics?.insets.bottom ?? 0) : 0;

/** No drag lets go faster than this, in points a second. */
const fastest = 3000;

/** Two frames on, when the screen shows what this one changed. */
const soon = (then: () => void) => requestAnimationFrame(() => requestAnimationFrame(then));

/** The actions that lead back out of a sheet. Any other one, such as a replacement, shows a new page. */
const leads = new Set(["GO_BACK", "POP", "POP_TO_TOP", "POP_TO"]);

interface Motion extends Pick<
  HeadedSheetProps,
  "onOpening" | "onLaidOut" | "onClosing" | "onClose" | "holds"
> {}

/**
 * Tells where the system's sheet lies and when it opens and closes, for a head that leaves it. Each
 * phone says so in its own way: iOS by the progress of its transition, which stands still under the
 * finger, Android by where the sheet is before each frame.
 */
export function useHeadedMotion(
  { onOpening, onLaidOut, onClosing, onClose, holds }: Motion,
  head: {
    readonly x: number;
    readonly size: number;
    /** The sheet's height at most, from where on it scrolls. */
    readonly tallest: number;
  },
) {
  // oxlint-disable-next-line studienbuch/no-window-width -- the sheet moves over the whole window.
  const window = useWindowDimensions();
  const navigation = useNavigation<SheetNavigation>();
  const { progress } = useTransitionProgress();
  const box = useRef({ width: 0, height: 0 });
  // Where Android's sheet rests in the window. On a tablet it stands in the middle.
  const rest = useRef<{ readonly top: number; readonly left: number }>(undefined);
  const scrolled = useRef(0);

  const spot = (down = 0): Flight.Spot => {
    const { width, height } = box.current;

    if (rest.current !== undefined) {
      const { top, left } = rest.current;

      return { x: left + head.x, y: top - scrolled.current + down, size: head.size };
    }

    const beside = height < head.tallest - 1 ? margin : 0;
    const drawn = (window.width - 2 * beside) / window.width;

    return {
      x: (window.width - width * drawn) / 2 + head.x * drawn,
      y: window.height - beside - (below + height + scrolled.current) * drawn + down,
      size: head.size * drawn,
    };
  };

  const opening = useStableCallback(onOpening);
  // Once for each time it closes: a finger's drag also ends in the stack's own word of it.
  const left = useRef(false);

  const closing = useStableCallback((down?: number, speed?: number) => {
    if (left.current) return;

    left.current = true;
    onClosing(down === undefined ? undefined : spot(down), Math.min(speed ?? 0, fastest));
  });

  const listen = useProgress(progress, (share, speed) => {
    const { height } = box.current;

    closing(share * height, speed * height);
  });

  // A finger may catch the sheet again on its way down.
  const stays = useStableCallback(() => {
    left.current = false;
    listen(false);
  });

  const { onFrame, onState } = useFall({
    // The way up counts as rest, since Android draws it without moving the sheet's place.
    onRest: (top, left) => {
      rest.current = { top, left };
      onLaidOut(spot());
    },
    onFall: (top, speed) => closing(top - (rest.current?.top ?? top), speed),
  });

  useEffect(() => {
    const ends = [
      navigation.addListener("transitionStart", ({ data }) => {
        if (!data.closing) opening();
        else if (Platform.OS === "ios") listen(true);
        else closing();
      }),
      navigation.addListener("transitionEnd", ({ data }) => {
        if (!data.closing) opening();
      }),
      navigation.addListener("gestureCancel", stays),
      navigation.addListener("sheetDetentChange", ({ data }) => {
        onState(data.stable);

        if (data.stable && data.index === 0) stays();
      }),
    ];

    return () => {
      for (const end of ends) end();
    };
  }, [navigation, opening, closing, listen, stays, onState]);

  // Android closes its sheet on a tap beside it and on the back gesture without a word before, so
  // the way out waits until the head has left. On iOS this would keep the finger from closing it.
  // `repeat` lifts the hold, where the same action once more would only be held again.
  usePreventRemove(Platform.OS === "android" && holds, ({ data: { action }, repeat }) => {
    if (!leads.has(action.type)) {
      repeat();

      return;
    }

    closing(0);
    soon(repeat);
  });

  return {
    onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      box.current = layout;

      if (Platform.OS === "ios") onLaidOut(spot());
    },
    onScroll: ({ nativeEvent: { contentOffset } }: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrolled.current = contentOffset.y;
    },
    onFrame,
    /** A button's way to close. The head leaves first: iOS moves a picture of the sheet away. */
    leave: () => {
      closing(0);
      soon(onClose);
    },
  };
}

/** A native stack's navigation with what it tells of its screens. */
interface SheetNavigation {
  addListener(
    type: "transitionStart" | "transitionEnd",
    listener: (event: { readonly data: { readonly closing: boolean } }) => void,
  ): () => void;
  addListener(type: "gestureCancel", listener: () => void): () => void;
  addListener(
    type: "sheetDetentChange",
    listener: (event: {
      readonly data: { readonly stable: boolean; readonly index: number };
    }) => void,
  ): () => void;
}

type Progress = ReturnType<typeof useTransitionProgress>["progress"];

/**
 * Whether iOS's sheet really closes: while it listens, the progress of its transition is silent under
 * the finger, then rises as the sheet falls or sinks as it springs back.
 */
export function useProgress(
  progress: Progress,
  onRise: (share: number, sharePerSecond: number) => void,
) {
  const last = useRef<{ readonly share: number; readonly at: number }>(undefined);
  const watching = useRef(false);
  const rise = useStableCallback(onRise);

  useEffect(() => {
    const id = progress.addListener(({ value: share }) => {
      if (!watching.current || share === 0 || share === 1) return;

      const at = performance.now();
      const before = last.current;

      last.current = { share, at };

      if (before === undefined || share <= before.share) return;

      watching.current = false;
      rise(share, ((share - before.share) / (at - before.at)) * 1000);
    });

    return () => progress.removeListener(id);
  }, [progress, rise]);

  const listen = useStableCallback((on: boolean) => {
    last.current = undefined;
    watching.current = on;
  });

  return listen;
}

/**
 * Where Android's sheet rests and whether it falls. Its state goes from rest to dragged and, once the
 * finger lets go, to settling, and tells of each change but not which one it is. Touches wouldn't do:
 * they end for JavaScript as soon as a scroll view takes over the drag.
 */
export function useFall(on: {
  readonly onRest: (top: number, left: number) => void;
  readonly onFall: (top: number, speed: number) => void;
}) {
  const state = useRef<"rests" | "dragged" | "settles">("rests");
  const last = useRef<{ readonly top: number; readonly at: number }>(undefined);
  const rests = useStableCallback(on.onRest);
  const fall = useStableCallback(on.onFall);

  return {
    onFrame: useStableCallback((top: number, left: number) => {
      const at = performance.now();
      const before = last.current;

      last.current = { top, at };

      if (state.current === "rests") rests(top, left);

      if (state.current !== "settles" || before === undefined || top <= before.top) return;

      fall(top, ((top - before.top) / (at - before.at)) * 1000);
    }),
    onState: useStableCallback((stable: boolean) => {
      state.current = stable ? "rests" : state.current === "dragged" ? "settles" : "dragged";

      // The finger's last frame may come late, so only frames after it tell where the sheet goes.
      if (state.current === "settles") last.current = undefined;
    }),
  };
}

/** Where the view around `SafeAreaProvider` is in Android's window before each frame. */
export function useSheetFrame(onFrame: (top: number, left: number) => void) {
  const { x, y } = useSafeAreaFrame();

  useEffect(() => onFrame(y, x), [onFrame, x, y]);
}
