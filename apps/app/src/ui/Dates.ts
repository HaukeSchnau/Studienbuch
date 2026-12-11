import * as DateTime from "effect/DateTime";

// Dates as the screens print them, by this device's calendar.

export * as Dates from "./Dates.ts";

/** A day as "28.10.2026". */
export const day = (at: DateTime.Utc) =>
  DateTime.formatLocal(at, { locale: "de-DE", day: "2-digit", month: "2-digit", year: "numeric" });
