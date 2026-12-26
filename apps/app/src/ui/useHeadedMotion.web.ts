/// <reference lib="dom" />
import type { Flight } from "@stu/ui/Flight";
import { useStableCallback } from "@stu/ui/useStableCallback";
import { type ComponentRef, useLayoutEffect, useRef, useState } from "react";
import type {
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  View,
} from "react-native";

import type { HeadedSheetProps } from "./HeadedSheet.tsx";
import { useSheetMotion } from "./useSheetMotion.web.ts";

const spotOf = (view: ComponentRef<typeof View> | null): Flight.Spot | undefined => {
  if (!(view instanceof HTMLElement)) return undefined;

  const { x, y, width } = view.getBoundingClientRect();

  return { x, y, size: width };
};

/**
 * useHeadedMotion.ts on the web, where we move the sheet ourselves (`useSheetMotion`) and so know when
 * it opens and closes. Pass `head` to the head's place. A finger takes the sheet anywhere, as long as
 * its content isn't scrolled.
 */
export function useHeadedMotion(
  {
    onOpening,
    onLaidOut,
    onClosing,
    onClose,
  }: Pick<HeadedSheetProps, "onOpening" | "onLaidOut" | "onClosing" | "onClose">,
  dialog: boolean,
  { closing, arrived }: { readonly closing?: boolean; readonly arrived?: boolean } = {},
) {
  const head = useRef<ComponentRef<typeof View>>(null);
  const scrolled = useRef(0);
  const [sizes, setSizes] = useState({ room: 0, content: 0 });

  const motion = useSheetMotion({
    dialog,
    ...(closing === undefined ? null : { closing }),
    ...(arrived === undefined ? null : { arrived }),
    takes: (by) => by > 0 && scrolled.current <= 0,
    onLeave: (speed) => onClosing(spotOf(head.current), speed),
    onClose,
  });

  const { sheet } = motion;

  // Where the head comes to rest, also while the sheet is on its way or grows with what it has read.
  const layOut = useStableCallback(() => {
    const element: unknown = sheet.current;
    const now = spotOf(head.current);

    if (!(element instanceof HTMLElement) || now === undefined) return;

    onLaidOut({ ...now, y: now.y - new DOMMatrix(getComputedStyle(element).transform).m42 });
  });

  const open = useStableCallback(() => {
    onOpening();
    layOut();
  });

  useLayoutEffect(() => open(), [open]);

  return {
    ...motion,
    head,
    /** Whether the content is taller than the sheet. */
    scrolls: sizes.content > sizes.room + 1,
    onSizes: {
      onLayout: ({ nativeEvent: { layout } }: LayoutChangeEvent) =>
        setSizes((before) => ({ ...before, room: layout.height })),
      onContentSizeChange: (_: number, content: number) =>
        setSizes((before) => ({ ...before, content })),
    },
    onScroll: ({ nativeEvent: { contentOffset } }: NativeSyntheticEvent<NativeScrollEvent>) => {
      scrolled.current = contentOffset.y;
    },
    onLayout: layOut,
  };
}
