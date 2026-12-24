import { expect, it } from "@effect/vitest";
import nunito from "@fontsource-variable/nunito/files/nunito-latin-wght-normal.woff2";
import latinExtended from "@fontsource-variable/nunito/files/nunito-latin-ext-wght-normal.woff2";
import { TextWidth } from "@stu/ui/TextWidth";
import * as Effect from "effect/Effect";

// @stu/ui has no browser runner, so its table of Nunito's widths is held against the font here. After
// an update of the font that moves them, the failure prints the font's own numbers for the table.
it.effect("the table of Nunito's widths is the font's", () =>
  Effect.gen(function* () {
    const faces = [
      new FontFace("Measured", `url(${nunito})`, { weight: "200 1000" }),
      new FontFace("Measured Extended", `url(${latinExtended})`, { weight: "200 1000" }),
    ];

    for (const face of faces) document.fonts.add(yield* Effect.promise(() => face.load()));

    const canvas = document.createElement("canvas").getContext("2d");

    const measured = (weight: TextWidth.Weight) =>
      Array.from(TextWidth.glyphs, (glyph) => {
        if (canvas === null) return Number.NaN;

        canvas.font = `${weight} 1000px Measured, "Measured Extended"`;

        return Math.round(canvas.measureText(glyph).width);
      });

    for (const weight of ["700", "800", "900"] as const) {
      const off = measured(weight).flatMap((width, index) => {
        const known = TextWidth.advances[weight][index] ?? Number.NaN;

        // The phones' font files round each weight on their own.
        return Math.abs(width - known) <= 3
          ? []
          : [`${TextWidth.glyphs[index] ?? ""} ${String(width)}`];
      });

      expect({ weight, off }).toEqual({ weight, off: [] });
    }
  }),
);
