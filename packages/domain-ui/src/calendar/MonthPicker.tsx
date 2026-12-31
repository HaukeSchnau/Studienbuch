import { Press } from "@stu/ui/Press";
import { type CivilTime, DateText } from "@stu/core";
import { Heading } from "@stu/ui/Heading";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusPastDisabled } from "@stu/ui/useFocusPastDisabled";
import { useWidth } from "@stu/ui/useWidth";
import * as Arr from "effect/Array";
import { useRef, useState, type ComponentRef, type RefObject } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import { DayFit } from "./DayFit.ts";
import { Pickable } from "./Pickable.ts";

declare module "react-native" {
  // react-native-web writes them to the DOM; native ignores them.
  interface AccessibilityProps {
    readonly "aria-pressed"?: boolean | undefined;
    readonly "aria-current"?: "date" | "page" | undefined;
  }
}

export interface MonthPickerProps {
  readonly value: CivilTime.PlainDate | null;
  readonly onChange: (date: CivilTime.PlainDate) => void;
  /** The days that can be picked. The others show greyed out. */
  readonly days: Pickable.Days;
  readonly today: CivilTime.PlainDate;
}

/**
 * A month of days to pick one from, Monday first, as the Flutter app's date picker showed it. Our
 * own on every platform, so the sheet looks and behaves the same on iOS, Android and the web.
 */
export function MonthPicker({ value, onChange, days, today }: MonthPickerProps) {
  const { color } = Theme.useTheme();
  const { month, previous, next } = useShownMonth(value ?? days.range.start, Pickable.reach(days));
  const { width, view } = useWidth();
  const column = width / 7;
  const { fontScale } = useWindowDimensions();
  const circle = DayFit.circle(column, fontScale);

  return (
    <View {...view} style={styles.picker}>
      <Head month={month} previous={previous} next={next} width={width} />
      <View style={styles.week}>
        {weekdays.map((day) => (
          <Text
            key={day}
            variant="footnote"
            maxFontSizeMultiplier={DayFit.growth(weekdays, "700", {
              size: Tokens.type.footnote.size,
              column,
            })}
            style={[styles.weekday, { color: color.inkSoft }]}
          >
            {day}
          </Text>
        ))}
      </View>
      {weeks(month).map((week) => (
        <View key={PlainDateFns.toString(week[0])} style={styles.week}>
          {week.map((day) => {
            const key = PlainDateFns.toString(day);

            const cell = [styles.cell, { height: Math.max(least, circle + Tokens.space.xs) }];

            if (day.month !== month.month) return <View key={key} style={cell} />;

            const enabled = Pickable.contains(days, day);
            const selected = value !== null && PlainDateFns.equals(day, value);
            const isToday = PlainDateFns.equals(day, today);

            return (
              <Press
                key={key}
                accessibilityRole="button"
                accessibilityLabel={DateText.full(day, today)}
                // The browser announces a pressed button and today's date. VoiceOver and TalkBack
                // read the selected state, which react-native-web leaves out, as ARIA has none for
                // a button.
                aria-pressed={selected}
                aria-current={isToday ? "date" : undefined}
                accessibilityState={{ selected }}
                disabled={!enabled}
                onPress={() => onChange(day)}
                style={cell}
              >
                {selected || isToday ? (
                  <View
                    style={[
                      styles.circle,
                      { width: circle, height: circle, borderRadius: circle / 2 },
                      selected
                        ? { backgroundColor: color.chosen }
                        : { borderWidth: 1.5, borderColor: color.chosen },
                    ]}
                  />
                ) : null}
                <Text
                  variant="callout"
                  maxFontSizeMultiplier={DayFit.numbers(Tokens.type.callout.size, column)}
                  weight={selected || isToday ? "bold" : undefined}
                  style={{
                    color: selected ? "#FFFFFF" : enabled ? color.ink : color.inkSoft,
                    opacity: enabled ? 1 : 0.45,
                  }}
                >
                  {String(day.day)}
                </Text>
              </Press>
            );
          })}
        </View>
      ))}
    </View>
  );
}

/**
 * The month's name between the arrows to the months beside it. Where a long name is too wide for that, all
 * of them stand above the arrows, so nothing moves from one month to the next.
 */
function Head({
  month,
  previous,
  next,
  width,
}: Omit<ReturnType<typeof useShownMonth>, "month"> & {
  readonly month: CivilTime.PlainDate;
  readonly width: number;
}) {
  const name = useRef<ComponentRef<typeof View>>(null);
  const longest = useWidth();
  const above = longest.width > width - 2 * Tokens.layout.minTarget;

  const title = (
    <View ref={name} tabIndex={-1}>
      <Heading
        variant="headline"
        weight="bold"
        accessibilityLiveRegion="polite"
        room={width}
        style={above ? styles.above : null}
      >
        {`${DateText.month(month)} ${String(month.year)}`}
      </Heading>
    </View>
  );

  const back = <Step label="Voriger Monat" icon="back" onPress={previous} beside={name} />;
  const forth = <Step label="Nächster Monat" icon="chevron" onPress={next} beside={name} />;

  return (
    <View>
      <View aria-hidden pointerEvents="none" style={styles.measure}>
        <View style={styles.line}>
          <View {...longest.view}>
            <Text variant="headline" weight="bold">
              {`September ${String(month.year)}`}
            </Text>
          </View>
        </View>
      </View>
      {above ? title : null}
      <View style={styles.head}>
        {back}
        {above ? null : title}
        {forth}
      </View>
    </View>
  );
}

/**
 * The month the picker shows, from the one holding `start`, and the steps to the months before and
 * after it as far as `range` reaches. It doesn't follow `start` once shown, so picking a day keeps
 * the month in place.
 */
export function useShownMonth(start: CivilTime.PlainDate, range: CivilTime.DateRange) {
  const [month, setMonth] = useState(() => PlainDateFns.startOfMonth(start));
  const first = PlainDateFns.startOfMonth(range.start);
  const last = PlainDateFns.startOfMonth(range.end);

  return {
    month,
    previous:
      PlainDateFns.compare(month, first) > 0
        ? () => setMonth(PlainDateFns.subtractMonths(month, 1))
        : undefined,
    next:
      PlainDateFns.compare(month, last) < 0
        ? () => setMonth(PlainDateFns.addMonths(month, 1))
        : undefined,
  };
}

const weekdays = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

/** The weeks that touch the month, Monday to Sunday. Days of the months around it fill the edges. */
const weeks = (month: CivilTime.PlainDate) => {
  const start = PlainDateFns.startOfWeek(month);
  const end = PlainDateFns.endOfMonth(month);
  const count = Math.ceil((PlainDateFns.diffDays(start, end) + 1) / 7);

  return Arr.makeBy(count, (week) =>
    Arr.makeBy(7, (day) => PlainDateFns.addDays(start, week * 7 + day)),
  );
};

function Step({
  label,
  icon,
  onPress,
  beside,
}: {
  readonly label: string;
  readonly icon: "back" | "chevron";
  /** Absent at the edge of the range. */
  readonly onPress: (() => void) | undefined;
  /** The month's name, which takes the keyboard focus from the arrow at the edge. */
  readonly beside: RefObject<ComponentRef<typeof View> | null>;
}) {
  const { color } = Theme.useTheme();
  const ref = useFocusPastDisabled(onPress === undefined, beside);

  return (
    <Press
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={onPress === undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.step,
        { opacity: onPress === undefined ? 0.3 : pressed ? 0.6 : 1 },
      ]}
    >
      <Icon name={icon} color={color.ink} size={22} />
    </Press>
  );
}

/** A day's height at least, which is Apple's target. */
const least = 44;

const styles = StyleSheet.create({
  picker: { gap: Tokens.space.xxs },
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: Tokens.space.xs,
  },
  step: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  week: { flexDirection: "row" },
  cell: { flex: 1, alignItems: "center", justifyContent: "center" },
  weekday: { flex: 1, textAlign: "center" },
  // Behind the number, whose line is taller than the circle in a narrow column.
  circle: { position: "absolute" },
  above: { textAlign: "center" },
  // The longest name on one line, however wide that is, without taking room.
  measure: { position: "absolute", left: 0, right: 0, height: 0, overflow: "hidden" },
  line: { position: "absolute", left: 0, top: 0, width: 1000, alignItems: "flex-start" },
});
