import * as Data from "effect/Data";

// The PDFs the app makes on the device, such as the Notfallkarte and "Einträge sichern", as data
// for the one writer (`PdfWriter`), which `PdfFile` loads when a screen asks for it.

export * as Pdf from "./Pdf.ts";

export type Font = "regular" | "bold";

/** How a paragraph of a flowing document looks: its font, size, colour and line height. */
export type Style = "title" | "heading" | "subheading" | "body" | "note";

/** Lines someone drew on a field of `width` by `height`: each stroke's points from its top left. */
export interface Drawing {
  readonly width: number;
  readonly height: number;
  readonly strokes: ReadonlyArray<ReadonlyArray<{ readonly x: number; readonly y: number }>>;
}

/** A JPEG as it is. A PDF shows one without decoding it first. */
export interface Image {
  readonly jpeg: Uint8Array;
  readonly width: number;
  readonly height: number;
  /** 3 for colour, 1 for grey. */
  readonly components: number;
}

/**
 * A paragraph of a flowing document. It wraps at the page's width and breaks across pages, and a
 * heading stays on the page of the line that follows it. A line break in `text` starts a new line.
 */
export interface Block {
  readonly style: Style;
  readonly text: string;
  /** Steps in from the left margin. */
  readonly indent?: number;
  /** Stays on the page of the next block's first line, as a heading does. */
  readonly keep?: boolean;
  /** Drawn small under the text, on the same page as its last line. */
  readonly drawing?: Drawing;
  /** Under the text, one large or two in a row, the first row on the page of the text's last line. */
  readonly images?: ReadonlyArray<Image>;
}

/** What a sheet draws, from the page's top left, in points. */
export type Mark = Data.TaggedEnum<{
  /** One line of text, with `top` at its baseline. */
  Text: {
    readonly left: number;
    readonly top: number;
    readonly font: Font;
    readonly size: number;
    readonly text: string;
    /** Grey instead of black. */
    readonly soft?: boolean;
    /** Extra space after each character, in points. */
    readonly spacing?: number;
    /** The widest the line may be: a longer one gets smaller, as a code that must stay whole. */
    readonly fit?: number;
  };
  /** A dashed outline to cut along. */
  DashedBox: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
  /** A drawing scaled to `width` points. */
  Strokes: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly drawing: Drawing;
  };
  Image: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
    readonly image: Image;
  };
}>;

export const Mark = Data.taggedEnum<Mark>();

export type Document = Data.TaggedEnum<{
  /** A4 pages of `blocks`, each with `footer` and its page number at the bottom. */
  Flow: {
    readonly title: string;
    readonly blocks: ReadonlyArray<Block>;
    readonly footer: string;
  };
  /** One A4 page of marks in fixed places. */
  Sheet: { readonly title: string; readonly marks: ReadonlyArray<Mark> };
}>;

export const Document = Data.taggedEnum<Document>();
