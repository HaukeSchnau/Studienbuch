import { useRefocus } from "@stu/ui/useRefocus";
import { useEffect, useEffectEvent } from "react";

/** A ref for a sticker that takes the focus back when `returned` turns true (`useOpenSubject`). */
export function useReturnedFocus(returned: boolean) {
  const { ref, refocus } = useRefocus();
  const back = useEffectEvent(refocus);

  useEffect(() => {
    if (returned) back();
  }, [returned]);

  return ref;
}
