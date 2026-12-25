import { assert, describe, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import { Offline } from "./Offline.ts";

describe("Offline", () => {
  it.effect("shows going offline after 2 seconds, and coming back at once", () =>
    Effect.gen(function* () {
      const after = (millis: number, disconnected: boolean) =>
        Stream.fromEffect(Effect.as(Effect.sleep(millis), disconnected));

      // Online from 0.5 s, a blip of 1.5 s between two attempts to connect, then 3 s offline.
      const disconnected = after(500, false).pipe(
        Stream.concat(after(1000, true)),
        Stream.concat(after(1500, false)),
        Stream.concat(after(2500, true)),
        Stream.concat(after(3000, false)),
      );

      const shown = yield* Offline.shown(disconnected).pipe(
        Stream.mapEffect((offline) =>
          Effect.map(Clock.currentTimeMillis, (millis) => [millis, offline] as const),
        ),
        Stream.runCollect,
        Effect.forkChild,
      );

      yield* TestClock.adjust(10_000);

      assert.deepStrictEqual(yield* Fiber.join(shown), [
        [500, false],
        [7500, true],
        [8500, false],
      ]);
    }),
  );
});

// Where the page's memory alone holds them, the reload that brings the new app deletes them.
it.each([
  { waiting: 1, kept: "device", says: /1 Änderung wartet auf diesem Gerät und kommt an/u },
  { waiting: 3, kept: "public computer", says: /gehen beim Neuladen verloren\. Schreib sie dir/u },
  { waiting: 1, kept: "private window", says: /geht beim Neuladen verloren\. Sichere sie .* PDF/u },
  { waiting: 0, kept: "public computer", says: /abgleichen\. Lade die Seite neu\.$/u },
] as const)(
  "an outdated app with $waiting waiting on a $kept says so",
  ({ waiting, kept, says }) => {
    assert.match(Offline.outdated(waiting, kept), says);
  },
);

describe("Offline.read", () => {
  it("an app the server needs updated says how many changes wait, in place of the offline chip", () => {
    const read = Offline.read(
      Option.some({ offline: true, waiting: 3, updateRequired: true }),
      false,
    );

    assert.deepStrictEqual(read.updateRequired, Option.some({ waiting: 3 }));
    assert.deepStrictEqual(read.offline, Option.none());
    // Entries still show that they wait.
    assert.isTrue(read.disconnected);
  });

  it("an engine that syncs, or hasn't started, needs no update", () => {
    const syncing = Option.some({ offline: false, waiting: 0, updateRequired: false });

    assert.deepStrictEqual(Offline.read(syncing, false).updateRequired, Option.none());
    assert.deepStrictEqual(Offline.read(Option.none(), false).updateRequired, Option.none());
  });

  it("offline, the chip counts what waits, unless the session has ended", () => {
    const offline = Option.some({ offline: true, waiting: 2, updateRequired: false });

    assert.deepStrictEqual(Offline.read(offline, false).offline, Option.some({ waiting: 2 }));
    assert.deepStrictEqual(Offline.read(offline, true).offline, Option.none());
  });
});
