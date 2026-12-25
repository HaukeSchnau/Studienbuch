/** The order of a term's courses in Noten's list. */
import { Standing } from "@stu/core";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import * as Order from "effect/Order";

import type { CourseLine, Graded } from "./GradeOverview.tsx";

export * as Ranking from "./Ranking.ts";

type Ranked = Pick<CourseLine, "subject" | "standing">;

/** As the scale stands from right to left; courses without a Stand last, each by its name. */
export const bestFirst = (scale: Option.Option<Graded>): Order.Order<Ranked> => {
  // Marks run from 1, the best, to 6.
  const better = Option.contains(scale, "Marks") ? -1 : 1;

  const rank = (course: Ranked) =>
    Option.match(Standing.value(course.standing), {
      onNone: () => Number.POSITIVE_INFINITY,
      onSome: (value) => -better * BigDecimal.toNumberUnsafe(value),
    });

  return Order.combine(
    Order.mapInput(Order.Number, rank),
    Order.make((a: Ranked, b: Ranked) => {
      const order = a.subject.localeCompare(b.subject, "de");

      return order < 0 ? -1 : order > 0 ? 1 : 0;
    }),
  );
};
