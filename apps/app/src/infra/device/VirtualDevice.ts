import * as Option from "effect/Option";
import { Platform } from "react-native";

// In a browser, `?device=a` and `?device=b` are two devices side by side, each with its own storage
// and owner tab (AGENTS.md, glossary; ADR 0014). A tab plays the device it was opened as. A phone is
// always just itself.

export * as VirtualDevice from "./VirtualDevice.ts";

const valid = /^[a-z0-9-]{1,32}$/u;

const key = "studienbuch:virtual-device";

/**
 * The device this tab plays. `?device=` decides when the address has it: a valid name picks that
 * device, anything else, such as an empty `?device=`, the browser's own. Without it the tab keeps
 * the device it had, which its storage remembers across reloads, because the router's addresses
 * drop `?device=`. A duplicated tab copies that storage and plays the same device.
 */
export function inTab(search: string, tab: Pick<Storage, "getItem" | "setItem" | "removeItem">) {
  const named = new URLSearchParams(search).get("device");

  const device = Option.fromNullishOr(named ?? tab.getItem(key)).pipe(
    Option.filter((value) => valid.test(value)),
  );

  if (named !== null)
    Option.match(device, {
      onNone: () => tab.removeItem(key),
      onSome: (value) => tab.setItem(key, value),
    });

  return device;
}

/** The device this tab plays by name, or none for the browser's own. */
export const name: Option.Option<string> =
  Platform.OS === "web" ? inTab(window.location.search, sessionStorage) : Option.none();

/** The device this tab plays, as `Device.Options.name` takes it. */
export const current = Option.getOrElse(name, () => (Platform.OS === "web" ? "browser" : "phone"));
