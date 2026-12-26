import { useAtom } from "@effect/atom-react";
import { useEffect, useState } from "react";

import { HomeworkPhotos } from "./HomeworkPhotos.ts";

/**
 * The photo of the homework `id` in the student's hand on this `page`. When the device folds, the
 * homework moves between the two pages, and the new one takes the photo over. A page never takes one
 * from its own kind: that one was left with its photo open, as by a browser's back.
 */
export function usePhotoInHand(id: string, page: HomeworkPhotos.InHand["page"]) {
  const [left, leave] = useAtom(HomeworkPhotos.inHand(id));
  const [holds, onHold] = useState(left?.page === page ? undefined : left?.photo);

  useEffect(() => {
    leave(holds === undefined ? undefined : { photo: holds, page });
  }, [leave, holds, page]);

  return { holds, onHold };
}
