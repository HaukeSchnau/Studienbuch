import { CivilTime, DateText } from "@stu/core";
import { Drawing } from "@stu/ui/Drawing";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import type { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { Vector } from "@stu/ui/Vector";
import { StyleSheet, View } from "react-native";

import type { GradeLine } from "./CourseGrades.tsx";
import { GradeArt } from "./GradeArt.ts";
import type { Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";
import { Spread } from "./Spread.ts";

export interface GradeCurveProps {
  readonly scale: Graded;
  /** Newest first, as the list below has them. Those on another scale have no place on the line. */
  readonly grades: ReadonlyArray<GradeLine>;
  /** The Halbjahr the line runs through. */
  readonly dates: CivilTime.DateRange;
  /** The course's colour, which the line takes. */
  readonly slot: Tokens.SubjectSlot;
  /** Its width where that is known before anything is drawn, as on the landing page. */
  readonly width?: number;
}

/**
 * The course's grades as their kinds' stickers on one line through the Halbjahr, the better the
 * higher. The list below says the same in words, so screen readers skip it.
 */
export function GradeCurve(props: GradeCurveProps) {
  const { layout, onLayout } = useLayout();
  const width = props.width ?? layout?.width;

  return (
    <View
      onLayout={props.width === undefined ? onLayout : undefined}
      aria-hidden
      style={styles.curve}
    >
      {width === undefined ? null : <Line {...props} width={width} />}
    </View>
  );
}

function Line({ scale, grades, dates, slot, width }: GradeCurveProps & { readonly width: number }) {
  const { color, subject } = Theme.useTheme();
  const placed = grades.filter(({ otherScale }) => otherScale === undefined).reverse();

  const axis = GradeText.wholeAxis(
    scale,
    placed.map(({ value }) => value),
  );

  const days = Math.max(1, CivilTime.daysUntil(dates.start, dates.end));

  const across = (date: CivilTime.PlainDate) =>
    Spread.place(
      Math.min(1, Math.max(0, CivilTime.daysUntil(dates.start, date) / days)),
      width - numbers,
      size,
    ) + numbers;

  const down = (value: number) => top + (1 - GradeText.position(axis, value)) * plot;

  const points = Spread.apart(
    placed.map(({ date, value }) => ({ x: across(date), y: down(value) })),
    size,
    width,
  );

  return (
    <View style={styles.curve}>
      <Vector
        width={width}
        height={tall}
        viewBox={`0 0 ${String(width)} ${String(tall)}`}
        paths={[
          ...axis.ticks.map((tick) => ({
            d: `M0 ${String(down(tick))}H${String(width)}`,
            stroke: color.rule,
            strokeWidth: 2,
          })),
          ...(points.length < 2
            ? []
            : [{ d: smooth(points), stroke: subject[slot].text, strokeWidth: 5 }]),
        ]}
        style={styles.lines}
      />
      {axis.ticks.map((tick) => (
        <Text
          key={tick}
          variant="footnote"
          weight="bold"
          maxFontSizeMultiplier={1.3}
          style={[styles.tick, { top: down(tick) - 19, color: color.inkSoft }]}
        >
          {String(tick)}
        </Text>
      ))}
      {months(dates).map((first) => (
        <Text
          key={CivilTime.format(first)}
          variant="footnote"
          weight="bold"
          maxFontSizeMultiplier={1.3}
          style={[styles.month, { left: across(first), color: color.inkSoft }]}
        >
          {DateText.month(first).slice(0, 3)}
        </Text>
      ))}
      {placed.map((grade, index) => {
        const { x, y } = points[index] ?? { x: 0, y: 0 };

        return (
          <View key={grade.id} style={[styles.sticker, { left: x - size / 2, top: y - size / 2 }]}>
            <Drawing xml={GradeArt.drawings[grade.kind]} size={size} />
          </View>
        );
      })}
    </View>
  );
}

/** Through each point with level tangents, so the line never rises above a grade it didn't reach. */
const smooth = (points: ReadonlyArray<Spread.Point>) =>
  points
    .map(({ x, y }, index) => {
      const before = points[index - 1];

      if (before === undefined) return `M${String(x)} ${String(y)}`;

      const middle = String((before.x + x) / 2);

      return `C${middle} ${String(before.y)} ${middle} ${String(y)} ${String(x)} ${String(y)}`;
    })
    .join("");

/** The first of every second month that begins in the Halbjahr. */
const months = ({ start, end }: CivilTime.DateRange) =>
  Array.from({ length: 12 }, (_, index) =>
    CivilTime.addMonths(CivilTime.addDays(start, 1 - start.day), index + 1),
  ).filter((first, index) => index % 2 === 0 && CivilTime.order(first, end) < 0);

const size = 38;

/** Left of the line, for the scale's numbers. */
const numbers = 22;

const top = size / 2 + 2;

const plot = 128;

/** With the months under the line. */
const tall = top + plot + size / 2 + 22;

const styles = StyleSheet.create({
  curve: { height: tall },
  lines: { position: "absolute", left: 0, top: 0 },
  tick: { position: "absolute", left: 0 },
  month: { position: "absolute", bottom: 0 },
  sticker: { position: "absolute" },
});
