import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";

import type { WeekItem } from "./WeekItem.ts";

export * as LessonColors from "./LessonColors.ts";

/** How a lesson is painted in the week. */
interface Colors {
  readonly fill: string;
  /** The fill's strength over the canvas. */
  readonly opacity: number;
  /** The words on it. */
  readonly ink: string;
  /** The letters of a subject without a sticker, on a blob in the surface's colour. */
  readonly letters: string;
}

/**
 * The week's colours: today's lessons in full, those of other days in tints, and what is over quieter
 * still. A cancelled lesson has no fill, only its dashed outline.
 */
export const useColors = (): ((cell: WeekItem.Cell, today: boolean) => Colors) => {
  const { color, subject } = Theme.useTheme();

  return ({ off, phase, mark }, today) => {
    const { fill, cell, onCell } = subject[mark.slot];

    if (off !== undefined) {
      return { fill: "transparent", opacity: 1, ink: color.inkSoft, letters: color.inkSoft };
    }

    if (phase === "past") {
      return {
        fill: cell,
        opacity: Tokens.pastLesson,
        ink: color.inkSoft,
        letters: color.inkSoft,
      };
    }

    return {
      ...(today ? { fill, ink: "#FFFFFF" } : { fill: cell, ink: onCell }),
      opacity: 1,
      letters: onCell,
    };
  };
};

/** How strongly a lesson's sticker shows in the week. Letters are quiet by their colour alone. */
export const quiet = ({ mark, off, phase }: WeekItem.Cell) =>
  mark.art === undefined ? 1 : off !== undefined ? 0.55 : phase === "past" ? 0.6 : 1;
