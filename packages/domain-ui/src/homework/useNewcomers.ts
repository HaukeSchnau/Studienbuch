import { useState } from "react";

/** Whether an id joined a list that was on screen already, so its print falls onto the sheet. */
export function useNewcomers(ids: ReadonlyArray<string>) {
  const [first] = useState(() => new Set(ids));

  return (id: string) => !first.has(id);
}
