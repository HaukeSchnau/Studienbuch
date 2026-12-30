import { assert, describe, it } from "@effect/vitest";
import { Ids } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import { DeviceStatus } from "./DeviceStatus.ts";

const space = (kind: string, arriving: boolean) => ({
  id: Ids.SpaceId.make(kind),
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

describe("DeviceStatus.readings", () => {
  it.effect("reads the clock at once, as a minute begins, and as the app comes back", () =>
    Effect.gen(function* () {
      const returns = yield* Queue.unbounded<void>();
      const read = yield* Queue.unbounded<number>();

      yield* DeviceStatus.readings(Stream.fromQueue(returns)).pipe(
        Stream.runForEach((at) => Queue.offer(read, at)),
        Effect.forkScoped,
      );

      assert.strictEqual(yield* Queue.take(read), 0);

      yield* TestClock.adjust("25 seconds");
      yield* Queue.offer(returns, undefined);
      assert.strictEqual(yield* Queue.take(read), 25_000);

      yield* TestClock.adjust("35 seconds");
      assert.strictEqual(yield* Queue.take(read), 60_000);

      // Coming back starts the minute's timer again, and the old one is gone.
      yield* TestClock.adjust("10 seconds");
      yield* Queue.offer(returns, undefined);
      assert.strictEqual(yield* Queue.take(read), 70_000);
      yield* TestClock.adjust("50 seconds");
      assert.strictEqual(yield* Queue.take(read), 120_000);
      assert.strictEqual(yield* Queue.size(read), 0);
    }),
  );
});
