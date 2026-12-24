import { assert, it } from "@effect/vitest";
import { Devices as Api } from "@stu/api/Devices";
import { DeviceName, Notebook } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { Devices } from "./Devices.ts";

const at = (iso: string) => DateTime.makeUnsafe(iso);

/** The names the notebook holds, by the session each device wrote its own under. */
const names = (entries: ReadonlyArray<readonly [string, string]>) =>
  new Map(entries.map(([session, name]) => [DeviceName.idOf(session), name]));

const device = (id: string, current: boolean, signedIn: string, renewed: string) =>
  Api.Device.make({ id, current, signedInAt: at(signedIn), renewedAt: at(renewed) });

const phone = device("phone", false, "2026-11-03T08:00:00Z", "2026-12-10T12:00:00Z");
const laptop = device("laptop", true, "2026-12-01T08:00:00Z", "2026-12-11T09:00:00Z");
const tablet = device("tablet", false, "2026-10-20T08:00:00Z", "2026-11-28T12:00:00Z");

it("lists this device first under its own name, the others by what they wrote", () => {
  const shown = Devices.shown(
    [phone, laptop, tablet],
    names([
      ["phone", "iPhone"],
      ["laptop", "a name this device wrote before"],
    ]),
    "Chrome auf macOS",
    at("2026-12-11T12:00:00Z"),
  );

  assert.deepStrictEqual(
    shown.map(({ id, name, current }) => [id, name, current]),
    [
      ["laptop", "Chrome auf macOS", true],
      ["phone", "iPhone", false],
      ["tablet", Devices.unnamed, false],
    ],
  );

  // In Germany's zone: 08:00 UTC is 10:00 in summer time and 09:00 after it.
  assert.deepStrictEqual(
    shown.map(({ detail }) => detail),
    [
      "Dieses Gerät, angemeldet am 01.12.2026 um 09:00",
      "Angemeldet am 03.11.2026 um 09:00, zuletzt aktiv gestern",
      "Angemeldet am 20.10.2026 um 10:00, zuletzt aktiv am 28.11.2026",
    ],
  );
});

it("writes this device's name only where the notebook lacks it", () => {
  const notebook = Option.some(Notebook.Id.make("notebook"));

  const named = (held: ReadonlyMap<string, string>, here: string) =>
    Option.map(
      Devices.naming(Option.some("laptop"), held, notebook, here),
      ({ session, name }) => `${session} ${name}`,
    );

  assert.deepStrictEqual(
    [
      named(new Map(), "Chrome auf macOS"),
      named(names([["laptop", "Chrome auf macOS"]]), "Chrome auf macOS"),
      named(names([["laptop", "Safari auf macOS"]]), "Chrome auf macOS"),
      named(names([["phone", "Chrome auf macOS"]]), "Chrome auf macOS"),
      named(new Map(), "   "),
      Option.map(Devices.naming(Option.none(), new Map(), notebook, "iPhone"), () => "written"),
      Option.map(
        Devices.naming(Option.some("laptop"), new Map(), Option.none(), "iPhone"),
        () => "written",
      ),
    ],
    [
      Option.some("laptop Chrome auf macOS"),
      Option.none(),
      Option.some("laptop Chrome auf macOS"),
      Option.some("laptop Chrome auf macOS"),
      // A blank name isn't one.
      Option.none(),
      // The device doesn't know its session yet, or holds no notebook yet.
      Option.none(),
      Option.none(),
    ],
  );
});

it("says heute and gestern by Germany's calendar day, across the clock changes", () => {
  const lastUse = (renewed: string, now: string) =>
    Devices.shown(
      [device("phone", false, "2026-01-05T08:00:00Z", renewed)],
      new Map(),
      "here",
      at(now),
    )[0]?.detail.replace(/^.*zuletzt aktiv /u, "");

  assert.deepStrictEqual(
    [
      // 00:30 on the Monday after the spring switch (29.03.), used on Sunday at 12:00.
      lastUse("2026-03-29T10:00:00Z", "2026-03-29T22:30:00Z"),
      // Midnight exactly, starting that Monday.
      lastUse("2026-03-29T10:00:00Z", "2026-03-29T22:00:00Z"),
      // 00:30 on the Monday after the autumn switch (25.10.), used on Sunday at 12:00. Minus 24
      // hours also lands on Sunday; the next row is the one the long Sunday breaks.
      lastUse("2026-10-25T11:00:00Z", "2026-10-25T23:30:00Z"),
      // 23:30 on that 25-hour Sunday, used on Saturday at 12:00.
      lastUse("2026-10-24T10:00:00Z", "2026-10-25T22:30:00Z"),
      // A normal day: today, yesterday, two days ago.
      lastUse("2026-12-11T07:00:00Z", "2026-12-11T12:00:00Z"),
      lastUse("2026-12-10T22:59:00Z", "2026-12-11T12:00:00Z"),
      lastUse("2026-12-09T22:59:00Z", "2026-12-11T12:00:00Z"),
      // Across the year.
      lastUse("2026-12-31T12:00:00Z", "2027-01-01T08:00:00Z"),
    ],
    ["gestern", "gestern", "gestern", "gestern", "heute", "gestern", "am 09.12.2026", "gestern"],
  );
});
