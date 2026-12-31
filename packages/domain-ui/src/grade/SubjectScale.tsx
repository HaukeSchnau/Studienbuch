import { Standing } from "@stu/core";
import { Glide } from "@stu/ui/Glide";
import { Press } from "@stu/ui/Press";
import { Swell } from "@stu/ui/Swell";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { useLayout } from "@stu/ui/useLayout";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import * as BigDecimal from "effect/BigDecimal";
import * as Option from "effect/Option";
import { type ComponentRef, useRef, useState } from "react";
import { type PointerEvent, StyleSheet, View } from "react-native";

import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import type { CourseLine, Graded } from "./GradeOverview.tsx";
import { GradeText } from "./GradeText.ts";
import { Spread } from "./Spread.ts";

export interface SubjectScaleProps {
  readonly scale: Graded;
  readonly courses: ReadonlyArray<CourseLine>;
  readonly average: Option.Option<Standing.Average>;
  /**
   * The courses of every Halbjahr on this scale, the shown one's too. They set the line's range and
   * its height, so only the stickers move when the Halbjahr changes.
   */
  readonly terms: ReadonlyArray<ReadonlyArray<CourseLine>>;
  /** The course that stands beside the list, whose sticker is larger. */
  readonly chosen?: string | undefined;
  /** A press on a course's sticker. The rows do the same for the keyboard and screen readers. */
  readonly onPress?: ((courseId: string) => void) | undefined;
}

interface Placed {
  /** By its subject, so a subject's sticker stays the same one in every term. */
  readonly key: string;
  readonly course: CourseLine;
  readonly value: number;
}

/** The courses with a Stand, in the order of `courses`. */
const stickers = (courses: ReadonlyArray<CourseLine>): ReadonlyArray<Placed> => {
  const seen = new Map<number, number>();

  return courses.flatMap((course) =>
    Option.match(Standing.value(course.standing), {
      onNone: () => [],
      onSome: (value) => {
        const { seed } = course.mark;
        const nth = seen.get(seed) ?? 0;

        seen.set(seed, nth + 1);

        return [
          {
            key: `${String(seed)}-${String(nth)}`,
            course,
            value: BigDecimal.toNumberUnsafe(value),
          },
        ];
      },
    }),
  );
};

/**
 * Every course with a Stand as its sticker on a line over the range the Stände span, the Schnitt
 * marked on it. When the Halbjahr changes, each sticker springs to its new place. The rows below say
 * the same in words, so screen readers skip it.
 */
export function SubjectScale(props: SubjectScaleProps) {
  const { layout, onLayout } = useLayout();

  return (
    <View onLayout={onLayout} aria-hidden style={styles.scale}>
      {layout === undefined ? null : <Line {...props} width={layout.width} />}
    </View>
  );
}

function Line({
  scale,
  courses,
  average,
  terms,
  chosen,
  onPress,
  width,
}: SubjectScaleProps & { readonly width: number }) {
  const { color } = Theme.useTheme();
  const { mouse, ...hovers } = useMouse(onPress !== undefined);
  const lines = terms.map((term) => stickers(term).map(({ value }) => value));
  const axis = GradeText.axis(scale, lines.flat());
  const share = (value: number) => GradeText.position(axis, value);

  const { size, height } = Spread.fit(
    lines.map((line) => line.map(share)),
    { width, steps: Math.abs(axis.to - axis.from) },
  );

  const at = (value: number) => Spread.place(share(value), width, size);
  const shown = stickers(courses);

  const levels = Spread.levels(
    shown.map(({ value }) => at(value)),
    size,
  );

  return (
    <View style={{ height: height + air + below }} {...hovers}>
      {Option.match(average, {
        onNone: () => null,
        onSome: ({ value }) => (
          <Glide
            spring="grade"
            x={at(BigDecimal.toNumberUnsafe(value))}
            style={[styles.mean, { backgroundColor: color.hero }]}
          />
        ),
      })}
      <View style={[styles.axis, { backgroundColor: color.track }]} />
      {axis.ticks.map((tick) => (
        <Text
          key={tick}
          variant="footnote"
          weight="bold"
          maxFontSizeMultiplier={1.3}
          style={[styles.tick, { left: at(tick), color: color.inkSoft }]}
        >
          {String(tick)}
        </Text>
      ))}
      {shown.map(({ key, course, value }, index) => (
        <Glide
          key={key}
          spring="grade"
          // They leave one after the other, so the eye can follow them.
          delay={index * 18}
          x={at(value) - size / 2}
          y={-(levels[index] ?? 0) * (size - 1)}
          style={styles.sticker}
        >
          <Swell
            size={
              (course.id === chosen ? larger : 1) *
              (mouse === undefined ? 1 : swells(mouse - at(value)))
            }
          >
            {onPress === undefined ? (
              <Subject mark={course.mark} size={size} />
            ) : (
              <Press
                focusable={false}
                tabIndex={-1}
                onPress={() => onPress(course.id)}
                style={styles.pressable}
              >
                <Subject mark={course.mark} size={size} />
              </Press>
            )}
          </Swell>
        </Glide>
      ))}
    </View>
  );
}

/** Where a mouse is across the scale, `undefined` without one over it, and with reduced motion. */
export function useMouse(follows: boolean) {
  const [mouse, setMouse] = useState<number | undefined>(undefined);
  const still = useReducedMotion();
  const line = useRef<ComponentRef<typeof View>>(null);

  const move = ({ nativeEvent }: PointerEvent) => {
    const left = line.current?.getBoundingClientRect().x;

    if (nativeEvent.pointerType === "mouse" && left !== undefined) {
      setMouse(nativeEvent.clientX - left);
    }
  };

  return {
    ref: line,
    mouse,
    ...(follows && !still
      ? { onPointerMove: move, onPointerLeave: () => setMouse(undefined) }
      : null),
  };
}

/** How large a sticker is that stands `away` points from the mouse, 1.3 right under it. */
const swells = (away: number) => 1 + 0.3 * Math.exp(-((away / 56) ** 2));

/** A subject's sticker on the canvas, or its letters on their blob for a subject without art. */
export function Subject({
  mark,
  size,
}: {
  readonly mark: SubjectMark.Mark;
  readonly size: number;
}) {
  return mark.art === undefined ? (
    <SubjectMarker mark={mark} size={size} />
  ) : (
    <SubjectSticker art={mark.art} size={size} />
  );
}

/** Under the line, for the numbers. */
const below = 27;

/** Above the topmost sticker, where the Schnitt's mark still shows. */
const air = 10;

const tickWidth = 30;

/** The chosen course's sticker, by this much. */
const larger = 1.25;

const styles = StyleSheet.create({
  scale: { minHeight: 60 },
  axis: { position: "absolute", left: 0, right: 0, bottom: 24, height: 3, borderRadius: 2 },
  tick: {
    position: "absolute",
    bottom: 0,
    width: tickWidth,
    marginLeft: -tickWidth / 2,
    textAlign: "center",
  },
  mean: {
    position: "absolute",
    left: -1.5,
    top: 0,
    bottom: 24,
    width: 3,
    borderRadius: 2,
  },
  sticker: { position: "absolute", left: 0, bottom: below },
  pressable: { cursor: "pointer" },
});
