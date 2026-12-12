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

it("keeps a run of headings and kept lines on the page of the line that follows them", () => {
  // The export chains a heading, a Halbjahr, a course and its Stand. Each filler length puts the
  // run at another height near the foot of the first page.
  Array.from({ length: 12 }, (_, filler) => 32 + filler).forEach((filler) => {
    const read = PdfTesting.text(
      flow([
        ...Array.from({ length: filler }, (_, index) => ({
          style: "body" as const,
          text: `Zeile ${String(index + 1)}`,
        })),
        { style: "heading", text: "Kurse und Noten" },
        { style: "subheading", text: "1. Halbjahr" },
        { style: "body", text: "Mathematik", keep: true },
        { style: "note", indent: 1, text: "Stand 12" },
      ]),
    );

    const pages = read.output.split("\f").filter((page) => page.trim() !== "");
    const page = pages.find((text) => text.includes("Kurse und Noten"));

    assert.include(page, "Stand 12", `after ${String(filler)} lines`);
  });
});

it("breaks a run of kept lines taller than a page only where it must", () => {
  const read = PdfTesting.text(
    flow([
      { style: "body", text: "Davor" },
      ...Array.from({ length: 80 }, (_, index) => ({
        style: "body" as const,
        text: `Zeile ${String(index + 1)}`,
        keep: true,
      })),
      { style: "body", text: "Danach" },
    ]),
  );

  const pages = read.output.split("\f").filter((page) => page.trim() !== "");

  // "Davor" alone, then the run from the top of the next page on.
  assert.strictEqual(pages.length, 3);
});
