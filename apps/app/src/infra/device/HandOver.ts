import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export * as HandOver from "./HandOver.ts";

/** A file the app made on the device, such as the Notfallkarte's PDF. */
export interface File {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

/** The platform didn't take the file, so the student doesn't have it. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "HandOver.Refused",
  {},
) {}

/** How a platform hands a file to the student. */
export interface HandOver {
  readonly give: (file: File) => Effect.Effect<void, Refused>;
  /**
   * How long to wait for `give`, which then says that the student got the file. It may still say so
   * later. Absent in a browser, which never does.
   */
  readonly tellsWithin?: Duration.Duration;
}

/**
 * iOS says it only as the print sheet closes, and might never. The sheet holds the whole file by then, so
 * what waits for it, such as "Abmelden", may go on.
 */
const patience = Duration.minutes(1);

/**
 * Hands a file over through the system's print view, which `print` opens. That can fail, as on an
 * Android phone without the memory for a PDF with many photos.
 */
export const printed = (
  print: (file: File) => Promise<void>,
  tellsWithin = patience,
): HandOver => ({
  tellsWithin,
  give: (file) =>
    Effect.tryPromise(() => print(file)).pipe(
      Effect.tapError((error) => Effect.logWarning("The print sheet didn't open", error)),
      Effect.mapError(() => Refused.make()),
    ),
});
