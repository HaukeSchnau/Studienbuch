import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { VirtualDevice } from "../device/VirtualDevice.ts";
import type { CrashReports } from "./CrashReports.ts";

const keyOf = (entry: CrashReports.Entry) =>
  `studienbuch:${VirtualDevice.current}:crash-reports:${entry}`;

/** A browser keeps none until its account says it may (`useHeldCrashReports`). */
export const holdsAtStart: CrashReports.Holding = "unknown";

/** The browser's `localStorage`. One that throws, as with blocked site data, holds nothing. */
export const crashStorage: CrashReports.Storage = {
  read: (entry) =>
    Option.liftThrowable(() => localStorage.getItem(keyOf(entry)))().pipe(
      Option.flatMap(Option.fromNullishOr),
    ),
  write: (entry, value) =>
    Effect.runSync(
      Effect.ignore(
        Effect.try(() =>
          Option.match(value, {
            onNone: () => localStorage.removeItem(keyOf(entry)),
            onSome: (text) => localStorage.setItem(keyOf(entry), text),
          }),
        ),
      ),
    ),
};
