import { useStableCallback } from "@stu/ui/useStableCallback";
import { useEffect } from "react";

/** Runs `then` once `now` turns true, such as a sheet's way out once its work is done. */
export function useWhen(now: boolean, then: () => void) {
  const once = useStableCallback(then);

  useEffect(() => {
    if (now) once();
  }, [now, once]);
}
