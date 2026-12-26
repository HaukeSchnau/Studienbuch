import { CivilTime, DateText } from "@stu/core";
import { Arrive } from "@stu/ui/Arrive";
import { Drawing } from "@stu/ui/Drawing";
import { Glide } from "@stu/ui/Glide";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import type { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { Vector } from "@stu/ui/Vector";
import { Wipe } from "@stu/ui/Wipe";
import { useState } from "react";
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
  /** Half as high, on a page that has to show the grades below it too. */
  readonly low?: boolean;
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
      style={{ height: tallOf(props.low) }}
    >
      {width === undefined ? null : <Line {...props} width={width} />}
    </View>
  );
}

function Line({
  scale,
  grades,
  dates,
  slot,
  width,
  low,
}: GradeCurveProps & { readonly width: number }) {
  const { color, subject } = Theme.useTheme();
  const first = useFirstGrades(grades);
  const tall = tallOf(low);
  const box = `0 0 ${String(width)} ${String(tall)}`;
  const placed = grades.filter(({ otherScale }) => otherScale === undefined).reverse();

  const axis = GradeText.wholeAxis(
    scale,
    placed.map(({ value }) => value),
  );

  // A low one has no room for the numbers between the ends.
  const ticks =
    low === true ? axis.ticks.filter((_, at, all) => at % (all.length - 1) === 0) : axis.ticks;

  const days = Math.max(1, CivilTime.daysUntil(dates.start, dates.end));

  const across = (date: CivilTime.PlainDate) =>
    Spread.place(
      Math.min(1, Math.max(0, CivilTime.daysUntil(dates.start, date) / days)),
      width - numbers,
      size,
    ) + numbers;

  const down = (value: number) => top + (1 - GradeText.position(axis, value)) * plotOf(low);

  const points = Spread.apart(
    placed.map(({ date, value }) => ({ x: across(date), y: down(value) })),
    size,
    width,
  );

  return (
    <View style={{ height: tall }}>
      <Vector
        width={width}
        height={tall}
        viewBox={box}
        paths={ticks.map((tick) => ({
          d: `M0 ${String(down(tick))}H${String(width)}`,
          stroke: color.rule,
          strokeWidth: 2,
        }))}
        style={styles.lines}
      />
      {ticks.map((tick) => (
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
      {points.length < 2 ? null : (
        // Drawn from the left as the page opens, and again with a grade that joins it.
        <Wipe
          key={placed.length}
          width={width}
          height={tall}
          delay={placed.length > first.size ? closes : 0}
          duration={placed.length > first.size ? 420 : 700}
          style={styles.lines}
        >
          <Vector
            width={width}
            height={tall}
            viewBox={box}
            paths={[{ d: smooth(points), stroke: subject[slot].text, strokeWidth: 5 }]}
          />
        </Wipe>
      )}
      {placed.map((grade, index) => {
        const { x, y } = points[index] ?? { x: 0, y: 0 };
        const joins = !first.has(grade.id);

        return (
          // A corrected grade springs to its new height.
          <Glide
            key={grade.id}
            spring="grade"
            x={x - size / 2}
            y={y - size / 2}
            style={styles.sticker}
          >
            <Arrive
              from={joins ? "sheet" : "small"}
              delay={joins ? closes : 120 + index * 110}
              duration={joins ? 560 : 340}
            >
              <Drawing xml={GradeArt.drawings[grade.kind]} size={size} />
            </Arrive>
          </Glide>
        );
      })}
    </View>
  );
}

/**
 * The ids of the grades there were when the line was first drawn. One that comes later flies up to its
 * place out of the sheet that entered it.
 */
export function useFirstGrades(grades: ReadonlyArray<Pick<GradeLine, "id">>): ReadonlySet<string> {
  const [first] = useState(() => new Set(grades.map(({ id }) => id)));

  return first;
}

/** The sheet over the line needs so long to clear it, in ms. */
const closes = 220;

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

const plotOf = (low = false) => (low ? 48 : 128);

/** With the months under the line. */
const tallOf = (low?: boolean) => top + plotOf(low) + size / 2 + 22;

const styles = StyleSheet.create({
  lines: { position: "absolute", left: 0, top: 0 },
  tick: { position: "absolute", left: 0 },
  month: { position: "absolute", bottom: 0 },
  sticker: { position: "absolute", left: 0, top: 0 },
});
