import * as Option from "effect/Option";
import { fromByteArray } from "react-native-quick-base64";

import { native } from "../../../modules/recovery-code/index.ts";
import { HandOver } from "./HandOver.ts";

// A phone app hands a PDF over through the system's print sheet (modules/recovery-code), which also
// saves it as a file: "In Dateien sichern" on iOS, "Als PDF speichern" on Android. It takes PDFs
// only. `download.web.ts` is the browser's. The entries with their photos take tens of megabytes,
// which only a native encoder turns into base64 without a long wait.

/** Where this platform can hand a file to the student, if it can. */
export const download = Option.map(native, (module) =>
  HandOver.printed(({ bytes, name }) => module.print(fromByteArray(bytes), name)),
);
