import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";

import { download } from "../device/download.ts";
import type { Pdf } from "./Pdf.ts";
import { Logging } from "../telemetry/Logging.ts";

// A document as a file the student keeps. The writer and its fonts load only when a screen asks
// for them, so the web's first load doesn't carry them.

export * as PdfFile from "./PdfFile.ts";

/**
 * The writer, loaded once. A screen that offers a PDF reads it while it shows, so a press writes
 * the file at once: a browser may refuse a download that comes after the press has ended.
 */
export const writer = Logging.runtime
  .atom(Effect.promise(() => import("./PdfWriter.ts")))
  .pipe(Atom.keepAlive);

/**
 * Writes `document` and hands it to the student as `name`, where the platform can (`download`): a
 * download on the web, the print sheet on phones.
 */
export const save = (get: Atom.FnContext, name: string, document: Pdf.Document) =>
  Option.match(download, {
    onNone: () => Effect.void,
    onSome: (handOver) =>
      Effect.flatMap(get.result(writer), ({ PdfWriter }) =>
        handOver({ name, type: "application/pdf", bytes: PdfWriter.make(document) }),
      ),
  });
