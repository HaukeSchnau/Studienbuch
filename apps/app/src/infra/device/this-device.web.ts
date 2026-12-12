import { DeviceName } from "@stu/core";

// What a browser calls itself in "Geräte" (`DeviceName`): the browser and the system it runs on.

/** The name this browser gives itself, such as "Chrome auf macOS". */
export const thisDeviceName = (): string =>
  DeviceName.ofBrowser(navigator.userAgent, navigator.maxTouchPoints > 1);
