import { useState } from "react";

/**
 * Whether the description shows. A homework that has one opens with it, and it stays once open, so
 * nothing closes under a student who clears it. `opened` tells that the student just asked for it.
 */
export function useDescriptionOpen(description: string) {
  const [opened, setOpened] = useState(false);
  const [had] = useState(description !== "");

  return { open: opened || had || description !== "", opened, show: () => setOpened(true) };
}
