import type { Devices as Api } from "@stu/api/Devices";
import { DeviceName, type Notebook } from "@stu/core";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Dates } from "../../ui/Dates.ts";

// "Geräte": the devices signed in to the account as the server lists them (`Devices.list`), named
// by what each wrote about itself into the notebook (`DeviceName`).

export * as Devices from "./Devices.ts";

/** One row of "Geräte". */
export interface Shown {
  readonly id: string;
  readonly name: string;
  readonly current: boolean;
  /** "11.12.2026 um 14:02", to the minute, so two phones of one day differ. */
  readonly signedIn: string;
  /** When it signed in, and for another device when it was last in use. */
  readonly detail: string;
}

/** A device that never wrote its name: one that never opened the notebook, or an older release. */
export const unnamed = "Anderes Gerät";

/** "heute", "gestern" or the date, by this device's calendar. */
const lastUse = (at: DateTime.Utc, now: DateTime.Utc) =>
  Dates.day(at) === Dates.day(now)
    ? "heute"
    : Dates.day(at) === Dates.day(DateTime.subtract(now, { days: 1 }))
      ? "gestern"
      : `am ${Dates.day(at)}`;

/**
 * The account's devices as "Geräte" shows them: this one first under the name it gives itself
 * (`here`), the others by sign-in under the names they wrote, or `unnamed`.
 */
export const shown = (
  devices: ReadonlyArray<Api.Device>,
  names: ReadonlyMap<string, string>,
  here: string,
  now: DateTime.Utc,
): ReadonlyArray<Shown> =>
  [...devices]
    .sort((a, b) => Number(b.current) - Number(a.current))
    .map((device) => {
      const signedIn = `${Dates.day(device.signedInAt)} um ${Dates.time(device.signedInAt)}`;

      return {
        id: device.id,
        current: device.current,
        name: device.current ? here : (names.get(device.id) ?? unnamed),
        signedIn,
        detail: device.current
          ? `Dieses Gerät, angemeldet am ${signedIn}`
          : `Angemeldet am ${signedIn}, zuletzt aktiv ${lastUse(device.renewedAt, now)}`,
      };
    });

const decodeName = Schema.decodeUnknownOption(DeviceName.Name);

/**
 * What `deviceName.set` writes so the other devices can name this one, if anything: its name
 * under its session in the notebook, when the notebook holds another or none.
 */
export const naming = (
  devices: ReadonlyArray<Api.Device>,
  names: ReadonlyMap<string, string>,
  notebook: Option.Option<Notebook.Id>,
  here: string,
): Option.Option<typeof DeviceName.set.args.Type> =>
  Option.all({
    notebook,
    current: Option.fromNullishOr(devices.find((device) => device.current)),
    name: decodeName(here.slice(0, 80)),
  }).pipe(
    Option.filter(({ current, name }) => names.get(current.id) !== name),
    Option.map(({ notebook: id, current, name }) => ({ notebook: id, session: current.id, name })),
  );
