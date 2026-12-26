import { useAtom } from "@effect/atom-react";
import { useEffect, useState } from "react";

import { usePages } from "../../ui/TwoPages.tsx";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";

/**
 * The photo of the homework `id` in the student's hand on this `page`. When the device folds, the
 * homework moves between the two pages, and the new one takes the photo over. A photo left open by a
 * browser's back stays closed: no page of the same kind takes it.
 */
export function usePhotoInHand(id: string, page: HomeworkPhotos.InHand["page"]) {
  const pages = usePages();
  const [left, leave] = useAtom(HomeworkPhotos.inHand(id));
  // The Übersicht opens a page of its own on a wide window too, and no fold led there.
  const folded = page === "Beside" || pages === "One";
  const [holds, onHold] = useState(folded && left?.page !== page ? left?.photo : undefined);

  useEffect(() => {
    leave(holds === undefined ? undefined : { photo: holds, page });
  }, [leave, holds, page]);

  return { holds, onHold };
}
