import type { Box } from "@stu/ui/lifting";
import { type ComponentRef, useRef, useState } from "react";
import type { View } from "react-native";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";

/** Which photo is in the student's hand, kept by whoever outlives the page the photos are on. */
export interface Hand {
  readonly holds: string | undefined;
  readonly onHold: (id: string | undefined) => void;
}

/**
 * Which of the prints on a page is in the student's hand, and where each of them lies. Without a
 * `hand`, the photo goes with the page.
 */
export function useLifted(photos: ReadonlyArray<HomeworkPhoto.Photo>, hand?: Hand) {
  const prints = useRef(new Map<string, ComponentRef<typeof View>>());
  const [holds, onHold] = useState<string>();
  const { holds: lifted, onHold: lift } = hand ?? { holds, onHold };
  const held = photos.find((each) => each.id === lifted);

  return {
    lifted,
    /** The one to view: on a new page, a photo in the hand is read again before it can show. */
    viewed: held?.picture._tag === "Loading" ? undefined : lifted,
    lift,
    putDown: () => lift(undefined),
    /** For the print of the photo `id`. */
    print: (id: string) => (view: ComponentRef<typeof View> | null) => {
      if (view === null) prints.current.delete(id);
      else prints.current.set(id, view);
    },
    /** Where the print of the photo `id` lies in the window. */
    from: (id: string) =>
      new Promise<Box | undefined>((resolve) => {
        const print = prints.current.get(id);

        if (print === undefined) resolve(undefined);
        else {
          print.measureInWindow((left, top, width, height) =>
            resolve({ left, top, width, height }),
          );
        }
      }),
    /** The photos that are here, as the viewer turns through them. */
    pictures: photos.flatMap(({ id, width, height, picture }, index) =>
      picture._tag === "Here"
        ? [{ id, width, height, uri: picture.uri, label: HomeworkPhoto.name(index, photos.length) }]
        : [],
    ),
  };
}
