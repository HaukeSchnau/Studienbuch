import * as Updates from "expo-updates";

import { Links } from "../../ui/Links.ts";

// The update banner's way to a build the server accepts, on the phones.

export * as UpdateAction from "./UpdateAction.ts";

export const label = "Aktualisieren";

/**
 * Restarts into an update the phone has downloaded already, which may bring the app back within the
 * server's contract, or else opens the store page.
 */
export const press = () => {
  if (Updates.latestContext.isUpdatePending) return void Updates.reloadAsync();

  // On the phones `Links.press` opens the page on press.
  toStore.onPress?.();
};

const toStore = Links.press(Links.store);
