import { useAtomMount } from "@effect/atom-react";

import { DeviceStorage } from "./DeviceStorage.ts";

/**
 * Opens Diagnose's storage check while the account's tabs show (`DeviceStorage.thisStart`), so
 * Diagnose only reads it. Renders nothing.
 */
export function StorageCheck() {
  useAtomMount(DeviceStorage.thisStart);

  return null;
}
