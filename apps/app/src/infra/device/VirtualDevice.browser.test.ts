import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { VirtualDevice } from "./VirtualDevice.ts";

/** One browser tab's sessionStorage. */
const newTab = () => {
  const items = new Map<string, string>();

  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
};

// The router's addresses drop `?device=`, so a tab opened as `?device=a` reloaded as the browser's
// own device after its first redirect or tab switch.
it("plays the device a tab was opened as, through reloads without ?device=", () => {
  const tab = Option.some(newTab());
  const other = Option.some(newTab());

  assert.deepStrictEqual(
    {
      opened: VirtualDevice.inTab("?device=a", tab),
      reloaded: VirtualDevice.inTab("", tab),
      reloadedWithQuery: VirtualDevice.inTab("?halbjahr=2", tab),
      switched: VirtualDevice.inTab("?device=b", tab),
      reloadedAfterSwitch: VirtualDevice.inTab("", tab),
      reset: VirtualDevice.inTab("?device=", tab),
      reloadedAfterReset: VirtualDevice.inTab("", tab),
      anotherTab: VirtualDevice.inTab("", other),
      invalid: VirtualDevice.inTab("?device=A/B", other),
    },
    {
      opened: Option.some("a"),
      reloaded: Option.some("a"),
      reloadedWithQuery: Option.some("a"),
      switched: Option.some("b"),
      reloadedAfterSwitch: Option.some("b"),
      reset: Option.none(),
      reloadedAfterReset: Option.none(),
      anotherTab: Option.none(),
      invalid: Option.none(),
    },
  );
});

// A full or blocked storage throws. The address still picks the device for this load, so a tab
// opened as `?device=a` never opens the browser's own device and its account.
it("plays the device of the address when its storage throws", () => {
  const throwing = () => {
    // oxlint-disable-next-line schnau/no-throwing-errors -- it plays a storage that is full
    throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
  };

  const full = Option.some({ getItem: () => null, setItem: throwing, removeItem: throwing });

  assert.deepStrictEqual(
    {
      full: VirtualDevice.inTab("?device=a", full),
      blocked: VirtualDevice.inTab("?device=a", Option.none()),
      blockedWithout: VirtualDevice.inTab("", Option.none()),
    },
    { full: Option.some("a"), blocked: Option.some("a"), blockedWithout: Option.none() },
  );
});
