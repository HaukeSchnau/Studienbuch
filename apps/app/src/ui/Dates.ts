import { DateText, School } from "@stu/core";
import * as DateTime from "effect/DateTime";

// Instants of the account, such as a device's sign-in, as the screens print them. They belong to
// no school, so they read in Germany's zone, as a device without a school row counts.

export * as Dates from "./Dates.ts";

const inGermany = (at: DateTime.Utc) => School.now(undefined, DateTime.toEpochMillis(at));

/** The calendar day of an instant. */
export const date = (at: DateTime.Utc) => inGermany(at).date;

/** The time of day of an instant, for `DateText.time`. */
export const timeOfDay = (at: DateTime.Utc) => inGermany(at).time;

/** A day as "28.10.2026". */
export const day = (at: DateTime.Utc) => DateText.numeric(date(at));

/** The time of day of an instant, as "14:32". */
export const time = (at: DateTime.Utc) => DateText.time(inGermany(at).time);
