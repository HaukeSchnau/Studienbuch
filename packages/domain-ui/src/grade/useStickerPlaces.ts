import type { Place } from "@stu/ui/useLands";
import { type ComponentRef, useCallback, useRef, useState } from "react";
import type { View } from "react-native";

/**
 * Where the courses' stickers stand on the first page of Noten, so the one that gets the first grade
 * flies from there to its row. `remember` measures them as a sheet opens over the page. On a page of
 * another width, as once a course stands beside it, they stood elsewhere.
 */
export function useStickerPlaces(termId: string, width: number) {
  const views = useRef(new Map<string, ComponentRef<typeof View>>());

  const [stood, setStood] = useState<{
    readonly termId: string;
    readonly width: number;
    readonly places: ReadonlyMap<string, Place>;
  }>();

  // Another Halbjahr's rows are no landing place, nor these ones once the student comes back.
  if (stood !== undefined && stood.termId !== termId) setStood(undefined);

  return {
    hold: useCallback((id: string, view: ComponentRef<typeof View> | null) => {
      if (view === null) views.current.delete(id);
      else views.current.set(id, view);
    }, []),
    remember: () => {
      const places = new Map<string, Place>();

      for (const [id, view] of views.current) {
        view.measureInWindow((x, y) => {
          places.set(id, { x, y });

          if (places.size === views.current.size) setStood({ termId, width, places });
        });
      }
    },
    of: (id: string) => (stood?.width === width ? stood.places.get(id) : undefined),
  };
}
