import { useReducedMotion } from "@stu/ui/useReducedMotion";
import { useEffect, useRef, useState } from "react";

/** Milliseconds until the sheet is out of the window. Its spring only settles after that. */
const gone = 260;

/**
 * useSheetLeave.ts on the web, where the sheet is ours: `leaving` lets it slide out first
 * (`useSheetMotion`), and then it closes. With reduced motion it closes at once.
 */
export function useSheetLeave(onClose: () => void) {
  const [leaving, setLeaving] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const still = useReducedMotion();

  // The browser's own way back may be faster, and must not go back twice.
  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    leaving,
    leave: () => {
      if (still) {
        onClose();
      } else if (!leaving) {
        setLeaving(true);
        timer.current = setTimeout(onClose, gone);
      }
    },
  };
}
