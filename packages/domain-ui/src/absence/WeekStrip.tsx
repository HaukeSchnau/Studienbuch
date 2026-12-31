import { CivilTime, DateText } from "@stu/core";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useSlide } from "@stu/ui/useSlide";
import { useWidth } from "@stu/ui/useWidth";
import { StyleSheet, View } from "react-native";

import { DayFit } from "../calendar/DayFit.ts";

export interface WeekStripProps {
  /** Monday to Friday of the week that holds the first day. */
  readonly week: ReadonlyArray<CivilTime.PlainDate>;
  readonly days: CivilTime.DateRange;
  /** The days an absence can take. */
  readonly open: CivilTime.DateRange;
  /** One day by a tap, or several as a finger drags across them. */
  readonly onDays: (days: CivilTime.DateRange) => void;
}

/** A school week as one strip, to tap a day of or to drag across several. */
export function WeekStrip({ week, days, open, onDays }: WeekStripProps) {
  const { color } = Theme.useTheme();
  const { width, view } = useWidth();
  const column = width / week.length;

  const slide = useSlide(week.length, (reached, from) => {
    const [first, last] = [Math.min(reached, from), Math.max(reached, from)];
    const across = week.slice(first, last + 1).filter((day) => CivilTime.contains(open, day));
    const start = across[0];
    const end = across.at(-1);

    if (start !== undefined && end !== undefined) onDays({ start, end });
  });

  return (
    <View {...view}>
      <View
        ref={slide.ref}
        onLayout={slide.onLayout}
        {...slide.handlers}
        role="group"
        aria-label="Tage"
        style={[styles.strip, { backgroundColor: color.sheetField }]}
      >
        {week.map((day) => {
          const on = CivilTime.contains(days, day);
          const can = CivilTime.contains(open, day);
          const starts = CivilTime.order(day, days.start) === 0;
          const ends = CivilTime.order(day, days.end) === 0;

          return (
            <Press
              key={day.day}
              gives="cell"
              accessibilityRole="button"
              accessibilityLabel={DateText.long(day)}
              // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
              aria-pressed={on}
              accessibilityState={{ selected: on }}
              disabled={!can}
              onPress={() => onDays({ start: day, end: day })}
              style={[
                styles.day,
                on ? { backgroundColor: color.chosen } : null,
                on && starts ? styles.first : null,
                on && ends ? styles.last : null,
                can ? null : styles.closed,
              ]}
            >
              <Text
                variant="footnote"
                weight="bold"
                maxFontSizeMultiplier={DayFit.growth(week.map(DateText.shortWeekday), "700", {
                  size: Tokens.type.footnote.size,
                  column,
                })}
                style={{ color: on ? "#FFFFFF" : color.inkSoft }}
              >
                {DateText.shortWeekday(day)}
              </Text>
              <Text
                variant="title2"
                weight="black"
                maxFontSizeMultiplier={DayFit.numbers(Tokens.type.title2.size, column)}
                style={{ color: on ? "#FFFFFF" : color.ink }}
              >
                {day.day}
              </Text>
            </Press>
          );
        })}
      </View>
    </View>
  );
}

const corner = Tokens.radius.tile;

const styles = StyleSheet.create({
  // The browser keeps the scroll up and down, and the strip takes the finger sideways.
  strip: { flexDirection: "row", borderRadius: corner, touchAction: "pan-y", userSelect: "none" },
  day: {
    flex: 1,
    minHeight: 70,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  first: { borderTopLeftRadius: corner, borderBottomLeftRadius: corner },
  last: { borderTopRightRadius: corner, borderBottomRightRadius: corner },
  closed: { opacity: 0.4, cursor: "auto" },
});
