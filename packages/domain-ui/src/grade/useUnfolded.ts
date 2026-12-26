import { useState } from "react";

/** Whether an explanation is folded out below its button, which each visit starts without. */
export function useUnfolded() {
  const [open, setOpen] = useState(false);

  return { open, toggle: () => setOpen((now) => !now) };
}
