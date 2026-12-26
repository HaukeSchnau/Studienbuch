import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { fromByteArray } from "react-native-quick-base64";

import { native } from "../../../modules/recovery-code/index.ts";

// A phone app hands a PDF over through the system's print sheet (modules/recovery-code), which also
// saves it as a file: "In Dateien sichern" on iOS, "Als PDF speichern" on Android. It takes PDFs
// only. `download.web.ts` is the browser's. The entries with their photos take tens of megabytes,
// which only a native encoder turns into base64 without a long wait.

/** A file the app made on the device, such as the Notfallkarte's PDF. */
export interface File {
  readonly name: string;
  readonly type: string;
  readonly bytes: Uint8Array;
}

export type Download = (file: File) => Effect.Effect<void>;

/**
 * How long the hand-over waits for the print sheet to close, which iOS might never say. The sheet holds
 * the whole file by then, so what waits for it, such as "Abmelden", may go on.
 */
const patience = Duration.minutes(1);

/** Where this platform can hand a file to the student, if it can. */
export const download = Option.map(
  native,
  (module): Download =>
    (file) =>
      Effect.tryPromise(() => module.print(fromByteArray(file.bytes), file.name)).pipe(
        Effect.catch((error) => Effect.logWarning("The print sheet didn't open", error)),
        Effect.timeoutOption(patience),
        Effect.asVoid,
      ),
);
