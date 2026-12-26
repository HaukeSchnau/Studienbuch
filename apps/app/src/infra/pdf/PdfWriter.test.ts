import { assert, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { Jpeg } from "../photos/Jpeg.ts";
import { JpegTesting } from "../photos/JpegTesting.ts";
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

it("places a block's photos as they are, two in a row or one large, and never without its line", () => {
  const photo = (width: number, height: number): Pdf.Image => ({
    jpeg: JpegTesting.photo(width, height),
    ...Option.getOrThrow(Jpeg.frameOf(JpegTesting.photo(width, height))),
  });

  const item = (title: string, images: ReadonlyArray<Pdf.Image>): ReadonlyArray<Pdf.Block> => [
    { style: "body", text: `Bis ${title}`, keep: true },
    { style: "body", text: title, images },
  ];

  const pdf = flow([
    ...item("Eins", [photo(3, 2)]),
    // No room for its row under it any more, so all of it goes to the next page.
    ...item("Drei", [photo(3, 2), photo(2, 3), photo(4, 2)]),
  ]);

  const pages = PdfTesting.text(pdf)
    .output.split("\f")
    .map((page) => ["Eins", "Bis Drei"].filter((text) => page.includes(text)));

  assert.deepStrictEqual(PdfTesting.images(pdf), [
    "1: 16 × 24 rgb, 4 ppi",
    "2: 16 × 24 rgb, 5 ppi",
    "2: 24 × 16 rgb, 7 ppi",
    // The odd one has its row to itself, so it is as large as a single one.
    "3: 16 × 32 rgb, 6 ppi",
  ]);
  assert.deepStrictEqual(pages.slice(0, 2), [["Eins"], ["Bis Drei"]]);
});
