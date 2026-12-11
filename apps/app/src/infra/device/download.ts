import type * as Effect from "effect/Effect";
import * as Option from "effect/Option";

// A phone app saves a file only through a native module, such as expo-print's print sheet or the
// share sheet, and the app has none of them yet (M3.6). `download.web.ts` is the browser's.

/** A file the app made on the device, such as the Notfallkarte's PDF. */
export interface File {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export type Download = (file: File) => Effect.Effect<void>;

/** Where this platform can hand a file to the student, if it can. */
export const download = Option.none<Download>();
