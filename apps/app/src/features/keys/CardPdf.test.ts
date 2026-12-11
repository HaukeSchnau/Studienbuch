import { assert, it } from "@effect/vitest";
import * as Redacted from "effect/Redacted";

import { PdfTesting } from "../../infra/pdf/PdfTesting.ts";
import { PdfWriter } from "../../infra/pdf/PdfWriter.ts";
import { CardPdf } from "./CardPdf.ts";

it("writes the card with its code, its day and German letters, as text a viewer reads back", () => {
  const code = "ZGWY-6WXJ-9MB6-RY62-G1SN-EM58-T7TN";
  const read = PdfTesting.text(PdfWriter.make(CardPdf.document(Redacted.make(code), "10.12.2026")));

  assert.isTrue(read.ok);
  assert.include(read.output, "Studienbuch · Notfallkarte");
  assert.include(read.output, "Erstellt am 10.12.2026");
  // The code is spaced out, so pdftotext may read gaps into it.
  assert.include(read.output.replace(/ /g, ""), code);
  assert.include(read.output, "Mit diesem Code öffnest du dein verschlüsseltes Notizbuch auf");
});

it("keeps a code of the widest letters on the card", () => {
  const code = "WWWW-WWWW-WWWW-WWWW-WWWW-WWWW-WWWW";

  const words = PdfTesting.words(
    PdfWriter.make(CardPdf.document(Redacted.make(code), "10.12.2026")),
  );

  const printed = words.filter((word) => word.text.includes("WWWW"));

  assert.isNotEmpty(printed);
  // The card's dashed edge, 56 + 420 points from the page's left.
  printed.forEach((word) => assert.isBelow(word.right, 476));
});
