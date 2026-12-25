import { useEffect, useState } from "react";
import { useStableCallback } from "@stu/ui/useStableCallback";

import type { PhotoViewerProps } from "./PhotoViewer.tsx";

/**
 * What the viewer keeps while a photo is in the hand: whether it is enlarged, whether "Foto entfernen?"
 * stands there, and how it leaves. A removed photo falls after its homework let it go already.
 */
export function usePhotoViewer({
  pictures,
  shown,
  onShow,
  onClose,
  onRemove,
  onFeel,
}: Omit<PhotoViewerProps, "from" | "insets">) {
  const [large, setLarge] = useState(false);
  const [asking, setAsking] = useState(false);
  const [leaving, setLeaving] = useState<"down" | "away">();
  const [removed, setRemoved] = useState<PhotoViewerProps["pictures"][number]>();
  const held = removed === undefined ? pictures : [removed];
  const index = held.findIndex((each) => each.id === shown);
  const lost = index < 0;
  const close = useStableCallback(onClose);

  // Another device took it off the homework meanwhile.
  useEffect(() => {
    if (lost) close();
  }, [lost, close]);

  const enlarge = (next: boolean) => {
    if (next === large) return;
    onFeel("tick");
    setLarge(next);
  };

  return {
    box: {
      pictures: held,
      index: Math.max(0, index),
      large,
      leaving,
      onTurn: (to: number) => {
        const next = held[to];

        if (next === undefined) return;
        onFeel("tick");
        setAsking(false);
        onShow(next.id);
      },
      onLarge: enlarge,
      onPutDown: () => {
        if (leaving !== undefined) return;
        onFeel("light");
        setLarge(false);
        setLeaving("down");
      },
      onGone: onClose,
    },
    asking,
    count: held.length,
    ask: () => {
      onFeel("light");
      setLarge(false);
      setAsking(true);
    },
    keep: () => {
      onFeel("light");
      setAsking(false);
    },
    remove: () => {
      const picture = held[index];

      if (picture === undefined || leaving !== undefined) return;
      onFeel("firm");
      setRemoved(picture);
      setLeaving("away");
      onRemove?.(picture.id);
    },
  };
}
