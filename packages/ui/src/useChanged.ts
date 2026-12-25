import { useState } from "react";

/**
 * Whether `value` has changed since the component mounted, for a stroke that draws itself when
 * something is ticked, and is simply there on a row that scrolls into view ticked.
 */
export function useChanged(value: boolean) {
  const [seen, setSeen] = useState({ value, changed: false });

  if (seen.value !== value) setSeen({ value, changed: true });

  return seen.changed;
}
