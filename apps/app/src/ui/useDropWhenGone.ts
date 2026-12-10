import { useStableCallback } from "@stu/ui/useStableCallback";
import { useEffect } from "react";

/**
 * Runs `drop` once a sheet finds what it edits gone, as when another device deleted it, so its
 * draft goes on every platform, also when the phones' sheet is swiped away without `onClose`.
 */
export function useDropWhenGone(gone: boolean, drop: () => void) {
  const dropOnce = useStableCallback(drop);

  useEffect(() => {
    if (gone) dropOnce();
  }, [gone, dropOnce]);
}
