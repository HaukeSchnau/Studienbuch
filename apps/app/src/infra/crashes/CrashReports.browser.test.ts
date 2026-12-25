import { describe, expect, it } from "@effect/vitest";
import type { Crash } from "@stu/api/Crash";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as TestClock from "effect/testing/TestClock";

import { CrashReports } from "./CrashReports.ts";
import { CrashServerTesting } from "./CrashServerTesting.ts";

const day = 24 * 60 * 60 * 1000;
const hour = 60 * 60 * 1000;

/** A device whose `storage` outlives a restart, which `make` again on the same one is. */
const deviceOn = (
  stored: Pick<Map<CrashReports.Entry, string>, "get" | "set" | "delete">,
  holding: CrashReports.Holding,
  clock = { now: 0 },
) =>
  CrashReports.make({
    storage: {
      read: (entry) => Option.fromNullishOr(stored.get(entry)),
      write: (entry, value) =>
        Option.match(value, {
          onNone: () => stored.delete(entry),
          onSome: (text) => stored.set(entry, text),
        }),
    },
    holding,
    now: () => clock.now,
  });

const entry = await CrashServerTesting.loaded("index");

/** The `index`th of the errors a test tells apart by where they were thrown. */
const error = (index: number) =>
  Object.assign(new Error("x"), {
    stack: `Error: x\n    at run (${entry}:1:${index})\nrun@${entry}:1:${index}`,
  });

const counts = (device: CrashReports.CrashReports) =>
  device.state().waiting.map((report) => report.count);

describe("CrashReports", () => {
  it("counts a crash up, holds 20 of them over restarts and forgets each after 7 days", () => {
    const stored = new Map<CrashReports.Entry, string>();
    const clock = { now: 0 };

    for (let index = 0; index < 25; index += 1)
      deviceOn(stored, "kept", clock).caught("js-fatal", error(index));

    clock.now = day;
    deviceOn(stored, "kept", clock).caught("js-fatal", error(3));

    const full = counts(deviceOn(stored, "kept", clock));

    clock.now = 7 * day - 1;
    const lastMoment = counts(deviceOn(stored, "kept", clock));

    clock.now = 7 * day;
    const after = counts(deviceOn(stored, "kept", clock));

    // The start deletes them from storage too, not only from what the app shows.
    const left = [...stored.values()].filter((text) => text.includes("js-fatal"));

    expect({ full, lastMoment, after, left }).toEqual({
      full: [1, 1, 1, 2, ...Array.from({ length: 16 }, () => 1)],
      lastMoment: full,
      after: [],
      left: [],
    });
  });

  // Legal's condition (D142): a public computer, and a browser that doesn't know yet, store none.
  it("stores nothing until an account may keep it, and never what a public computer caught", () => {
    const stored = new Map<CrashReports.Entry, string>();
    const device = deviceOn(stored, "unknown");
    const held = () => ({ stored: stored.size, counts: counts(device) });

    device.caught("render", error(1));
    const beforeSignIn = held();

    device.hold("kept", "mia");
    const signedIn = { ...held(), restarted: counts(deviceOn(stored, "kept")) };

    device.hold("unknown");
    const signedOut = held();

    device.hold("public");
    device.caught("render", error(2));
    const publicComputer = held();

    // Lena signs in and out with "Öffentlicher Computer" still ticked, then Tom signs in.
    device.hold("public", "lena");
    const lenas = held();

    device.hold("public");
    const left = held();

    device.hold("public", "tom");
    device.caught("render", error(3));
    device.turn(false);
    device.hold("unknown");
    device.hold("kept");

    expect({
      beforeSignIn,
      signedIn,
      signedOut,
      publicComputer,
      lenas,
      left,
      next: { on: device.state().on, counts: held().counts },
    }).toEqual({
      beforeSignIn: { stored: 0, counts: [1] },
      signedIn: { stored: 1, counts: [1], restarted: [1] },
      signedOut: { stored: 0, counts: [] },
      publicComputer: { stored: 0, counts: [1] },
      lenas: { stored: 0, counts: [1] },
      left: { stored: 0, counts: [] },
      next: { on: true, counts: [] },
    });
  });

  it("the switch deletes what waits and catches nothing until it is on again, over restarts", () => {
    const stored = new Map<CrashReports.Entry, string>();
    const device = deviceOn(stored, "kept");

    device.caught("js-error", error(1));
    device.turn(false);
    device.caught("js-error", error(2));

    const restarted = deviceOn(stored, "kept");
    restarted.caught("js-error", error(3));
    const off = { on: restarted.state().on, counts: counts(restarted) };

    restarted.turn(true);
    restarted.caught("js-error", error(4));

    // A full storage takes nothing more, and still lets go of what it has.
    const full: Pick<Map<CrashReports.Entry, string>, "get" | "set" | "delete"> = {
      get: (entry) => stored.get(entry),
      set: () => stored,
      delete: (entry) => stored.delete(entry),
    };

    const later = counts(deviceOn(stored, "kept"));
    const crowded = deviceOn(full, "kept");
    crowded.turn(false);
    crowded.caught("js-error", error(5));

    expect({ off, on: later, full: { on: crowded.state().on, counts: counts(crowded) } }).toEqual({
      off: { on: false, counts: [] },
      on: [1],
      full: { on: false, counts: [] },
    });
  });

  it.effect("sends once an hour, keeps what happens meanwhile and what got no answer", () =>
    Effect.gen(function* () {
      const stored = new Map<CrashReports.Entry, string>();
      const clock = { now: 0 };
      const device = deviceOn(stored, "kept", clock);
      const sent: Array<ReadonlyArray<number>> = [];

      /** One send with `outcome`, during which the app crashes as `meanwhile` says. */
      const send = (outcome: CrashReports.Outcome, meanwhile: ReadonlyArray<number> = []) =>
        device.send(({ reports }) =>
          Effect.sync(() => {
            sent.push(reports.map((report) => report.count));

            for (const index of meanwhile) device.caught("js-error", error(index));

            return outcome;
          }),
        );

      const wait = (time: number) =>
        Effect.andThen(
          TestClock.adjust(time),
          Effect.sync(() => {
            clock.now += time;
          }),
        );

      device.caught("js-error", error(1));

      // Offline, then at once when the network is back.
      yield* send("unreached");
      yield* send("answered", [1, 2]);
      const meanwhile = counts(device);

      // Within the hour nothing goes. The app then dies during a send, which never answers.
      yield* send("answered");
      yield* wait(hour);
      yield* device
        .send(({ reports }) => {
          sent.push(reports.map((report) => report.count));

          return Effect.interrupt;
        })
        .pipe(Effect.exit);

      // The next starts of a crash loop send nothing for an hour, then the same reports once more.
      const restarted = deviceOn(stored, "kept", clock);
      yield* restarted.send(() => Effect.die("sent within the hour"));
      yield* wait(hour);
      yield* send("later");
      const later = counts(device);
      yield* wait(hour);
      yield* send("answered");

      expect({ sent, meanwhile, later, left: counts(device) }).toEqual({
        sent: [[1], [1], [1, 1], [1, 1], [1, 1]],
        meanwhile: [1, 1],
        later: [1, 1],
        left: [],
      });
    }),
  );

  it.effect("the answer to a send settles nothing that a later session caught", () =>
    Effect.gen(function* () {
      const device = deviceOn(new Map(), "unknown");

      device.hold("public", "lena");
      device.caught("render", error(1));

      yield* device.send(() =>
        Effect.sync(() => {
          device.hold("public");
          device.hold("public", "tom");
          device.caught("render", error(1));

          return "answered" as const;
        }),
      );

      expect(counts(device)).toEqual([1]);
    }),
  );

  // The privacy notice says so: a phone that stayed closed for long sends nothing of that time.
  it.effect("a start deletes reports past their 7 days before anything is sent", () =>
    Effect.gen(function* () {
      const stored = new Map<CrashReports.Entry, string>();
      const clock = { now: 0 };

      deviceOn(stored, "kept", clock).caught("js-fatal", error(1));

      clock.now = 6 * day;
      deviceOn(stored, "kept", clock).caught("js-fatal", error(2));

      clock.now = 7 * day;
      const started = deviceOn(stored, "kept", clock);
      const left = stored.get("queue");
      const sent: Array<Crash.Payload> = [];

      yield* started.send((payload) =>
        Effect.sync(() => {
          sent.push(payload);

          return "answered" as const;
        }),
      );

      const columns = sent.flatMap(({ reports }) => reports.map(({ frames }) => frames[0]?.col));

      expect({ stored: [left?.includes('"col":1'), left?.includes('"col":2')], columns }).toEqual({
        stored: [false, true],
        columns: [2],
      });
    }),
  );
});
