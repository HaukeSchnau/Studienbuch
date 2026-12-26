import { describe, expect, it } from "@effect/vitest";

import { Tokens } from "./Tokens.ts";

// WCAG 2 contrast ratio of two `#RRGGBB` colours. Any other format, such as a named colour,
// measures NaN and fails.
const contrast = (foreground: string, background: string) => {
  if (![foreground, background].every((hex) => /^#[\dA-F]{6}$/i.test(hex))) return Number.NaN;

  const luminance = (hex: string) => {
    const channel = (offset: number) => {
      const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;

      return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
    };

    return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
  };

  const [lighter, darker] = [luminance(foreground), luminance(background)].sort((a, b) => b - a);

  return ((lighter ?? 0) + 0.05) / ((darker ?? 0) + 0.05);
};

const white = "#FFFFFF";

// A colour laid over an opaque `#RRGGBB`, as `#RRGGBB`. An opaque colour or any other format comes
// back unchanged: `#RRGGBB` covers what is under it, and anything else measures NaN and fails.
const over = (color: string, background: string) => {
  const rgba = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(color);

  if (rgba === null) return color;

  const [r = 0, g = 0, b = 0, a = 1] = rgba.slice(1).map(Number);

  const mix = (value: number, offset: number) =>
    Math.round(value * a + Number.parseInt(background.slice(offset, offset + 2), 16) * (1 - a))
      .toString(16)
      .padStart(2, "0");

  return `#${mix(r, 1)}${mix(g, 3)}${mix(b, 5)}`;
};

/** `#RRGGBB` at an opacity, as `over` reads it. */
const faded = (hex: string, opacity: number) =>
  `rgba(${[1, 3, 5].map((offset) => String(Number.parseInt(hex.slice(offset, offset + 2), 16))).join(", ")}, ${String(opacity)})`;

// Body text needs 4.5:1. Text of at least 24 px, or 19 px bold, needs 3:1, and so does the edge
// that shows where a control is (WCAG 1.4.11).
const body = 4.5;
const large = 3;
const edge = 3;

// The pairs of design-language.md's contrast table, against the WCAG minimum rather than the
// measured ratio, so a token can move as long as it stays readable.
const pairs = (palette: Tokens.Palette, scheme: Tokens.Scheme) =>
  [
    ["ink on canvas", palette.ink, palette.canvas, body],
    ["ink on surface", palette.ink, palette.surface, body],
    ["inkSoft on canvas", palette.inkSoft, palette.canvas, body],
    ["inkSoft on surface", palette.inkSoft, palette.surface, body],
    ["accent on surface", palette.accent, palette.surface, body],
    ["accent on canvas", palette.accent, palette.canvas, body],
    ["accent on accentTint", palette.accent, palette.accentTint, body],
    ["accent on tabBar", palette.accent, palette.tabBar, body],
    ["inkSoft on tabBar", palette.inkSoft, palette.tabBar, body],
    ["accent on tabPill", palette.accent, palette.tabPill, edge],
    ["accent on railPill", palette.accent, palette.railPill, body],
    ["onAccent on accent", palette.onAccent, palette.accent, body],
    ["onAction on action", palette.onAction, palette.action, body],
    ["white on hero", white, palette.hero, scheme === "light" ? large : body],
    ["white on panel", white, palette.panel, body],
    ["white on panelBand", white, palette.panelBand, body],
    ["panelMark on panel", palette.panelMark, palette.panel, edge],
    ["ink on sheetField", palette.ink, palette.sheetField, body],
    ["inkSoft on sheetField", palette.inkSoft, palette.sheetField, body],
    ["inkSoft on sheet", palette.inkSoft, palette.sheet, body],
    ["white on chosen", white, palette.chosen, body],
    ["fieldRing on sheet", palette.fieldRing, palette.sheet, edge],
    ["danger on dangerTint", palette.danger, palette.dangerTint, body],
    ["warning on warningTint", palette.warning, palette.warningTint, body],
    // A banner's way out, such as "Anmelden".
    ["action on warningTint", palette.action, palette.warningTint, body],
    ["ink on sky", palette.ink, palette.sky, body],
    ["noteInk on note", palette.noteInk, palette.note, body],
    ["onExam on exam", palette.onExam, palette.exam, body],
    ["paperInk on paper", palette.paperInk, palette.paper, body],
    ["paperSoft on paper", palette.paperSoft, palette.paper, body],
    ["paperAccent on paper", palette.paperAccent, palette.paper, body],
    ["paperInk on paperFold", palette.paperInk, palette.paperFold, body],
    ["paperInk on paperNote", palette.paperInk, palette.paperNote, body],
    ["paperSoft on paperFold", palette.paperSoft, palette.paperFold, body],
    ["paperWarning on paper", palette.paperWarning, palette.paper, body],
    ["paperWarning on paperFold", palette.paperWarning, palette.paperFold, body],
    ["ink on unfolded", palette.ink, palette.unfolded, body],
    ["inkSoft on unfolded", palette.inkSoft, palette.unfolded, body],
    ["action on unfolded", palette.action, palette.unfolded, body],
    ["white on examMark", white, palette.examMark, body],
    // "Geklärt" on a missed exam's sheet.
    ["white on paperAccent", white, palette.paperAccent, body],
    // The snow under the wave keeps the light ink in both schemes.
    ["light ink on snowGround", Tokens.color.light.ink, palette.snowGround, body],
    ["onHomework on homework", palette.onHomework, palette.homework, body],
    // A field fills with the canvas and sits on a card.
    ["fieldEdge on surface", palette.fieldEdge, palette.surface, edge],
    ["fieldEdge on canvas", palette.fieldEdge, palette.canvas, edge],
    // The focus ring around a pill field or a code box, red on an invalid field. Where a phone
    // draws no shadow, the ring is only the edge, against the field's own fill.
    ["fieldRing on surface", palette.fieldRing, palette.surface, edge],
    ["fieldRing on canvas", palette.fieldRing, palette.canvas, edge],
    ["fieldRing on fieldFill", palette.fieldRing, over(palette.fieldFill, palette.surface), edge],
    ["danger on surface", palette.danger, palette.surface, edge],
    ["danger on fieldFill", palette.danger, over(palette.fieldFill, palette.surface), edge],
    ...Object.entries(Tokens.subject).flatMap(([slot, colors]) => {
      const [text, tint, onCell, cell] =
        scheme === "light"
          ? [colors.text, colors.tint, colors.onCell, colors.cell]
          : [colors.textDark, colors.tintDark, colors.textDark, colors.tintDark];

      return [
        [`onCell on the ${slot} cell`, onCell, cell, body],
        [
          `inkSoft on a past ${slot} cell`,
          palette.inkSoft,
          over(faded(cell, Tokens.pastLesson), palette.canvas),
          body,
        ],
        [`${slot} text on ${slot} tint`, text, tint, body],
        [`${slot} text on surface`, text, palette.surface, body],
        // Paper is light in both schemes.
        [`${slot} text on paper`, colors.text, palette.paper, body],
      ] as const;
    }),
  ] as const;

describe("Tokens", () => {
  for (const scheme of ["light", "dark"] as const) {
    const palettes = {
      [scheme]: Tokens.color[scheme],
      [`${scheme}, high contrast`]: { ...Tokens.color[scheme], ...Tokens.highContrast[scheme] },
    };

    for (const [name, palette] of Object.entries(palettes)) {
      it.each(pairs(palette, scheme))(
        `${name}: %s is readable`,
        (_, foreground, background, minimum) => {
          expect(contrast(foreground, background)).toBeGreaterThanOrEqual(minimum);
        },
      );
    }
  }

  it.each(Object.entries(Tokens.subject))(
    "white labels on the %s subject fill are readable",
    (_, slot) => {
      expect(contrast(white, slot.fill)).toBeGreaterThanOrEqual(body);
    },
  );

  it("measures the reference pair of the design table", () => {
    // White on the brand green is the reason text moved to #097D00 (D50).
    expect(contrast(white, Tokens.color.light.hero)).toBeCloseTo(3.24, 2);
  });
});
