import { assert, describe, it } from "@effect/vitest";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { DeviceStatus } from "./DeviceStatus.ts";

const space = (kind: string, arriving: boolean) => ({
  id: kind,
  kind,
  role: "owner",
  version: null,
  syncedAt: null,
  arriving,
});

describe("DeviceStatus.notebookArriving", () => {
  it("keeps the notebook's lists and agenda badges back until it has arrived whole once", () => {
    const cases = [
      ["the spaces aren't read yet", AsyncResult.initial(), true],
      ["the notebook is arriving", AsyncResult.success([space("notebook", true)]), true],
      ["only the school is arriving", AsyncResult.success([space("school", true)]), false],
      ["the notebook arrived whole", AsyncResult.success([space("notebook", false)]), false],
    ] as const;

    for (const [name, held, arriving] of cases) {
      assert.strictEqual(DeviceStatus.notebookArriving(held), arriving, name);
    }
  });
});
