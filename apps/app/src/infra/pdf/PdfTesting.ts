import * as NodeChildProcess from "node:child_process";

// Reads a PDF back with poppler's tools (the dev shell's `poppler-utils`), which read it as a
// viewer would: a PDF that pdftotext can't turn back into its text can't be searched or copied.

export * as PdfTesting from "./PdfTesting.ts";

const run = (command: string, args: ReadonlyArray<string>, pdf: Uint8Array) => {
  const result = NodeChildProcess.spawnSync(command, args, {
    input: pdf,
    encoding: "utf8",
  });

  return { ok: result.status === 0 && result.stderr === "", output: result.stdout };
};

/** The text pdftotext reads from the PDF, in reading order, and whether it read it without a complaint. */
export const text = (pdf: Uint8Array) =>
  run("pdftotext", ["-enc", "UTF-8", "-layout", "-", "-"], pdf);

/** Each image pdfimages finds: its page, its size in pixels and how many of them print on an inch. */
export const images = (pdf: Uint8Array) =>
  Array.from(
    run("pdfimages", ["-list", "-"], pdf).output.matchAll(
      /^ +(\d+) +\d+ image +(\d+) +(\d+) +(\S+) .* jpeg +\S+ +\d+ +\d+ +(\d+) /gm,
    ),
    ([, page, width, height, color, ppi]) =>
      `${page ?? ""}: ${width ?? ""} × ${height ?? ""} ${color ?? ""}, ${ppi ?? ""} ppi`,
  );

/** Each word pdftotext finds, with where it ends on the page, in points from the left. */
export const words = (pdf: Uint8Array) =>
  Array.from(
    run("pdftotext", ["-bbox", "-", "-"], pdf).output.matchAll(
      /<word xMin="[\d.]+" yMin="[\d.]+" xMax="([\d.]+)" yMax="[\d.]+">([^<]*)<\/word>/g,
    ),
    ([, right, text]) => ({ text: text ?? "", right: Number(right) }),
  );
