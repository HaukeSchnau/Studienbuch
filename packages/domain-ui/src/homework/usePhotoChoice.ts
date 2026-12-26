import { useState } from "react";
import { Keyboard } from "react-native";

import type { Feel } from "./useHomeworkList.tsx";

/** Whether the way to a new photo is folded out. It folds in once a photo is chosen. */
export function usePhotoChoice(reading: boolean, onFeel: Feel) {
  const [open, setOpen] = useState(false);

  if (open && reading) setOpen(false);

  return {
    open,
    toggle: () => {
      onFeel("light");
      Keyboard.dismiss();
      setOpen(!open);
    },
  };
}
