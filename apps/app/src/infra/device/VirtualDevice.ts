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
 * drop `?device=`. A duplicated tab copies that storage. A storage that throws remembers nothing.
 */
export function inTab(
  search: string,
  tab: Option.Option<Pick<Storage, "getItem" | "setItem" | "removeItem">>,
) {
  const named = new URLSearchParams(search).get("device");

  const kept = Option.flatMap(
    tab,
    Option.liftThrowable((storage) => storage.getItem(key)),
  );

  const device = Option.fromNullishOr(named ?? Option.getOrNull(kept)).pipe(
    Option.filter((value) => valid.test(value)),
  );

  if (named !== null)
    Option.flatMap(
      tab,
      Option.liftThrowable((storage) =>
        Option.match(device, {
          onNone: () => storage.removeItem(key),
          onSome: (value) => storage.setItem(key, value),
        }),
      ),
    );

  return device;
}

// A browser that blocks the site's storage throws at the first touch of `sessionStorage`.
const session = Option.liftThrowable(() => sessionStorage)();

/** The device this tab plays by name, or none for the browser's own. */
export const name: Option.Option<string> =
  Platform.OS === "web" ? inTab(window.location.search, session) : Option.none();

/** The device this tab plays, as `Device.Options.name` takes it. */
export const current = Option.getOrElse(name, () => (Platform.OS === "web" ? "browser" : "phone"));
