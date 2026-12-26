import type { Box } from "@stu/ui/lifting";
import { type ComponentRef, useRef, useState } from "react";
import type { View } from "react-native";

import { HomeworkPhoto } from "./HomeworkPhoto.ts";

/** Which of the prints on a page is in the student's hand, and where each of them lies. */
export function useLifted(photos: ReadonlyArray<HomeworkPhoto.Photo>) {
  const prints = useRef(new Map<string, ComponentRef<typeof View>>());
  const [lifted, setLifted] = useState<string>();

  return {
    lifted,
    lift: setLifted,
    putDown: () => setLifted(undefined),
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
