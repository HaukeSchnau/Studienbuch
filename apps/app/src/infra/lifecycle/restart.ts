import { reloadAppAsync } from "expo";

/** Starts the app's JavaScript afresh. `restart.web.ts` is the browser's. */
export const restart = () => {
  void reloadAppAsync();
};
