import { assert, it } from "@effect/vitest";

import { Pdf } from "./Pdf.ts";
import { PdfTesting } from "./PdfTesting.ts";
import { PdfWriter } from "./PdfWriter.ts";

// iOS types ’ and “ ”, names carry ğ, ş and ł, and an emoji is a character Nunito lacks.
const typed = "Lena’s „Referat“ “Kapitel 3” – 5 € ğ ş ł 😀";

const flow = (blocks: ReadonlyArray<Pdf.Block>) =>
  PdfWriter.make(Pdf.Document.Flow({ title: "Meine Einträge", blocks, footer: "Fußzeile" }));

it("writes text that pdftotext reads back, an emoji Nunito lacks included", () => {
  const read = PdfTesting.text(
    flow([
      { style: "title", text: "Meine Einträge" },
      { style: "body", text: typed },
      { style: "note", indent: 1, text: "Привет, Ünïcödé" },
    ]),
  );

  assert.isTrue(read.ok);
  assert.include(read.output, "Meine Einträge");
  assert.include(read.output, typed);
  assert.include(read.output, "Привет, Ünïcödé");
});

it("embeds only the glyphs it draws", () => {
  // Nunito's outlines alone take about 70 KB.
  assert.isBelow(flow([{ style: "body", text: typed }]).byteLength, 25_000);
});

it("breaks a long text at the margin and a long flow across pages, each with the footer and its number", () => {
  const read = PdfTesting.text(
    flow([
      { style: "heading", text: "Hausaufgaben" },
      { style: "body", text: "Wort ".repeat(400) },
      ...Array.from({ length: 60 }, (_, index) => ({
        style: "body" as const,
        text: `Zeile ${String(index + 1)}`,
      })),
    ]),
  );

  const pages = read.output.split("\f").filter((page) => page.trim() !== "");

  assert.strictEqual(pages.length, 2);
  assert.include(pages[0], "Seite 1 von 2");
  assert.include(pages[1], "Seite 2 von 2");
  pages.forEach((page) => assert.include(page, "Fußzeile"));
  assert.include(pages[1], "Zeile 60");
  // No line holds the whole paragraph.
  assert.isTrue(read.output.split("\n").every((line) => line.length < 120));
});
