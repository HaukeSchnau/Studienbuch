import type { ReactNode } from "react";

/** A phone has one database and no tabs, so nothing waits here. `DeviceGate.web.tsx` is the browser's. */
export function DeviceGate({
  children,
}: {
  readonly children: ReactNode;
  /** What a browser shows when it refuses the device's lock. A phone never does. */
  readonly blocked: ReactNode;
}) {
  return children;
}
