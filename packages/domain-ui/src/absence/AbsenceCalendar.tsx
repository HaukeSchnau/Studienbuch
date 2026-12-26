import { type CivilTime, DateText } from "@stu/core";
import { Drawing } from "@stu/ui/Drawing";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { useLayout } from "@stu/ui/useLayout";
import * as Arr from "effect/Array";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { StatusArt } from "../status/StatusArt.ts";
import { AbsenceText } from "./AbsenceText.ts";

/** One absence on a day. */
export interface OnDay {
  /** Its id. */
  readonly absence: string;
  /** Someone still has to sign it. */
  readonly open: boolean;
  /** What it says once the day is tapped. */
  readonly text: string;
}

/** A day on which the student missed lessons. */
export interface MissedDay {
  readonly absences: Arr.NonEmptyReadonlyArray<OnDay>;
  readonly lessons: number;
  /** They had other lessons that day. */
  readonly inPart: boolean;
  /** Someone still has to sign. */
  readonly open: boolean;
  /** A missed Klausur isn't sorted out, also where everyone has signed. */
  readonly examOpen: boolean;
  /** The Klausuren they missed, for a screen reader: "Klausur in Mathematik verpasst". */
  readonly exams: ReadonlyArray<string>;
}

/** A school day of the term, or one without school. */
export interface Day {
  readonly date: CivilTime.PlainDate;
  readonly school: boolean;
  /** It is still to come. */
  readonly ahead: boolean;
  readonly missed?: MissedDay | undefined;
}

export interface Week {
  readonly monday: CivilTime.PlainDate;
  /** Monday to Friday. */
  readonly days: ReadonlyArray<Day>;
}

export interface AbsenceCalendarProps {
  readonly weeks: ReadonlyArray<Week>;
  /** The day whose words stand below. */
  readonly chosen: CivilTime.PlainDate | undefined;
  /** The term has no absence yet, so the squares stand without their legend. */
  readonly empty: boolean;
  /** The student chose it, so a screen reader hears its words. */
  readonly tapped: boolean;
  readonly onChoose: (date: CivilTime.PlainDate) => void;
  /** The absence's own page. */
  readonly onOpen: (absence: string) => void;
  /** On a page of its own the squares grow with it. Else they are a phone's, beside the switch. */
  readonly grows?: boolean;
  /** Stands beside the squares with the chosen day under it, on a page wider than it is tall. */
  readonly aside?: ReactNode;
}

/** A phone's square. */
const usual = 23;

/** The largest one, on a page of its own. */
const largest = 35;

const gap = Tokens.space.xs;
const half = gap / 2;

/** How far a square's touch reaches where no other one is. */
const reach = Tokens.space.md;

const monthLine = Tokens.type.footnote.line;

const same = (a: CivilTime.PlainDate, b: CivilTime.PlainDate | undefined) =>
  b !== undefined && a.year === b.year && a.month === b.month && a.day === b.day;

/**
 * A Halbjahr as one square per school day and one column per week, in as many rows as the width needs.
 * A missed day is filled, halfway if only some lessons were missed. One that someone still has to sign
 * is yellow and carries a line to sign on, and a missed Klausur has its red mark. What the colours mean,
 * and who decides about an excuse, comes with the first absence.
 */
export function AbsenceCalendar({
  weeks,
  empty,
  chosen,
  tapped,
  onChoose,
  onOpen,
  grows = false,
  aside,
}: AbsenceCalendarProps) {
  const { color } = Theme.useTheme();
  const { layout, onLayout } = useLayout();
  const size = grows ? grown(weeks.length, layout?.width ?? 0) : usual;
  const across = columns(weeks.length, layout?.width ?? 0, size);

  const all = weeks.flatMap((week) => week.days);
  const day = all.find((each) => same(each.date, chosen));
  const anyExam = all.some(({ missed }) => missed !== undefined && missed.exams.length > 0);

  const squares = (
    <View onLayout={onLayout} style={[styles.rows, aside === undefined ? null : styles.wider]}>
      {layout === undefined
        ? null
        : Arr.chunksOf(weeks, across).map((row) => (
            <View key={DateText.numeric(row[0].monday)} style={styles.row}>
              {row.map((week, index) => (
                <WeekColumn
                  key={DateText.numeric(week.monday)}
                  week={week}
                  month={named(row, index)}
                  chosen={chosen}
                  size={size}
                  onChoose={onChoose}
                />
              ))}
            </View>
          ))}
    </View>
  );

  const words =
    day?.missed === undefined ? null : (
      <Chosen date={day.date} missed={day.missed} tapped={tapped} leads={grows} onOpen={onOpen} />
    );

  return (
    <View style={styles.calendar}>
      {aside === undefined ? (
        squares
      ) : (
        <View style={styles.sides}>
          {squares}
          <View style={styles.aside}>
            {aside}
            {words}
          </View>
        </View>
      )}
      {/* Right below, so a tapped day's words show above the tab bar. */}
      {aside === undefined ? words : null}
      {empty ? null : (
        <>
          <View style={styles.key}>
            <Key text="entschuldigt">
              <KeySquare open={false} />
            </Key>
            <Key text="noch offen">
              <KeySquare open />
            </Key>
            {anyExam ? (
              <Key text={AbsenceText.examMissed("Klausur")}>
                <ExamMark />
              </Key>
            ) : null}
          </View>
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {AbsenceText.schoolDecides}
          </Text>
        </>
      )}
    </View>
  );
}

/** How many weeks stand side by side: as many as fit, shared evenly between the rows. */
const columns = (weeks: number, width: number, size: number) => {
  const fit = Math.max(1, Math.floor((width + gap) / (size + gap)));

  return Math.max(1, Math.ceil(weeks / Math.ceil(weeks / fit)));
};

/** The largest square with which the weeks take two rows, and no smaller than a phone's. */
const grown = (weeks: number, width: number) =>
  Math.min(
    largest,
    Math.max(usual, Math.floor((width + gap) / Math.max(1, Math.ceil(weeks / 2))) - gap),
  );

/**
 * Whether the month's name stands over a week: over the first that begins in it, and over each row's
 * first, unless the next month's name follows at once and would run into it.
 */
const named = (row: ReadonlyArray<Week>, index: number) => {
  const month = (at: number) => row[at]?.monday.month;

  return (
    month(index - 1) !== month(index) &&
    // A row's last week has no room for a name, unless it is the row's only one.
    (month(index + 1) === month(index) || row.length === 1)
  );
};

function WeekColumn({
  week,
  month,
  chosen,
  size,
  onChoose,
}: {
  readonly week: Week;
  readonly month: boolean;
  readonly chosen: CivilTime.PlainDate | undefined;
  readonly size: number;
  readonly onChoose: (date: CivilTime.PlainDate) => void;
}) {
  const { color } = Theme.useTheme();
  const { fontScale } = useWindowDimensions();
  const any = week.days.some(({ missed }) => missed !== undefined);

  return (
    <View
      role={any ? "group" : undefined}
      aria-label={any ? `Woche vom ${dayAndMonth(week.monday)}` : undefined}
      style={[styles.week, { width: size }]}
    >
      <View aria-hidden style={{ height: monthLine * fontScale }}>
        {month ? (
          <View style={[styles.monthName, { width: 4 * (size + gap) }]}>
            <Text variant="footnote" weight="bold" style={{ color: color.inkSoft }}>
              {DateText.month(week.monday).slice(0, 3)}
            </Text>
          </View>
        ) : null}
      </View>
      {week.days.map((day, index) => (
        <Square
          key={day.date.day}
          day={day}
          above={week.days[index - 1]?.missed !== undefined}
          below={week.days[index + 1]?.missed !== undefined}
          chosen={same(day.date, chosen)}
          size={size}
          onChoose={() => onChoose(day.date)}
        />
      ))}
    </View>
  );
}

function Square({
  day: { date, school, ahead, missed },
  above,
  below,
  chosen,
  size,
  onChoose,
}: {
  readonly day: Day;
  /** The day before or after can be tapped as well, so this one reaches no further than half the gap. */
  readonly above: boolean;
  readonly below: boolean;
  readonly chosen: boolean;
  readonly size: number;
  readonly onChoose: () => void;
}) {
  const { color } = Theme.useTheme();
  const box = { width: size, height: size, borderRadius: rounding(size) };

  if (missed === undefined) {
    return school ? (
      <View
        aria-hidden
        style={[
          box,
          ahead
            ? { borderWidth: 2, borderColor: color.schoolDay }
            : { backgroundColor: color.schoolDay },
        ]}
      />
    ) : (
      <View aria-hidden style={[box, styles.closed]}>
        <View style={[styles.dot, { backgroundColor: color.schoolDay }]} />
      </View>
    );
  }

  return (
    <Press
      gives="cell"
      accessibilityRole="button"
      accessibilityLabel={spoken(date, missed)}
      // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
      aria-pressed={chosen}
      accessibilityState={{ selected: chosen }}
      hitSlop={{ top: above ? half : reach, bottom: below ? half : reach, left: half, right: half }}
      onPress={onChoose}
      style={[
        box,
        styles.pressable,
        chosen
          ? { outlineWidth: 3, outlineColor: color.ink, outlineStyle: "solid", outlineOffset: 2 }
          : null,
      ]}
    >
      <Fill inPart={missed.inPart} open={missed.open} size={size} />
      {missed.exams.length === 0 ? null : (
        <View style={styles.exam}>
          <ExamMark />
        </View>
      )}
    </Press>
  );
}

/** A missed day's colour, over the whole square or half of it, and the line that waits to be signed. */
function Fill({
  inPart,
  open,
  size,
}: {
  readonly inPart: boolean;
  readonly open: boolean;
  readonly size: number;
}) {
  const { color } = Theme.useTheme();
  const paint = open ? color.dayOpen : color.dayMissed;

  return (
    <View
      style={[
        styles.fill,
        { borderRadius: rounding(size) },
        inPart
          ? {
              backgroundImage: `linear-gradient(135deg, ${paint} 50%, ${color.schoolDay} 50%)`,
            }
          : { backgroundColor: paint },
      ]}
    >
      {open ? (
        // On half a day the line lies over the empty half, which is dark in the dark scheme.
        <View style={[styles.unsigned, { backgroundColor: inPart ? color.ink : color.paperInk }]} />
      ) : null}
    </View>
  );
}

/** The red mark of a missed Klausur. */
function ExamMark() {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.examMark, { backgroundColor: color.examMark }]}>
      <Text allowFontScaling={false} style={styles.mark}>
        !
      </Text>
    </View>
  );
}

function KeySquare({ open }: { readonly open: boolean }) {
  return (
    <View style={styles.keyFill}>
      <Fill inPart={false} open={open} size={usual} />
    </View>
  );
}

function Key({ text, children }: { readonly text: string; readonly children: ReactNode }) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.keyPart}>
      <View aria-hidden style={styles.keyMark}>
        {children}
      </View>
      <Text variant="footnote" weight="bold" style={{ color: color.inkSoft }}>
        {text}
      </Text>
    </View>
  );
}

/** The chosen day's absences, each with the way to its own page. A day can hold two. */
function Chosen({
  date,
  missed: { absences },
  tapped,
  leads,
  onOpen,
}: {
  readonly date: CivilTime.PlainDate;
  readonly missed: MissedDay;
  readonly tapped: boolean;
  /** The only way to the absence's page from here, as its slip beside marks the day, so it says so. */
  readonly leads: boolean;
  readonly onOpen: (absence: string) => void;
}) {
  const { color } = Theme.useTheme();

  // With the day, as two days can hold the same and the same words are read out once.
  useAnnounceStatus(
    tapped ? `${dayAndMonth(date)}. ${absences.map(({ text }) => text).join(" ")}` : undefined,
  );

  return (
    <View accessibilityLiveRegion="polite">
      {absences.map(({ absence, open, text }, index) => (
        <Press
          key={absence}
          accessibilityRole="button"
          accessibilityLabel={`${dayAndMonth(date)}, ${text}`}
          onPress={() => onOpen(absence)}
          style={styles.chosen}
        >
          <Drawing xml={open ? StatusArt.pencil : StatusArt.drawings.confirmed} size={46} />
          <View style={styles.words}>
            {index === 0 ? (
              <Text variant="title3" weight="black">
                {dayAndMonth(date)}
              </Text>
            ) : null}
            <Text variant="callout" weight="bold">
              {text}
            </Text>
          </View>
          {leads ? <Icon name="chevron" color={color.inkSoft} size={18} /> : null}
        </Press>
      ))}
    </View>
  );
}

/** "30. November" */
const dayAndMonth = (date: CivilTime.PlainDate) => `${String(date.day)}. ${DateText.month(date)}`;

const spoken = (date: CivilTime.PlainDate, { lessons, inPart, open, exams }: MissedDay) =>
  [
    `${DateText.long(date)}: ${AbsenceText.lessons(lessons)}`,
    ...(inPart ? ["ein Teil des Tages"] : []),
    open ? "noch offen" : "entschuldigt",
    ...exams,
  ].join(", ");

/** The same roundness at every size. */
const rounding = (size: number) => Math.round(size * 0.3);

const styles = StyleSheet.create({
  calendar: { gap: Tokens.space.md },
  rows: { gap: Tokens.space.sm },
  // The squares need the room more than the numbers beside them.
  sides: { flexDirection: "row", gap: Tokens.space.xl },
  wider: { flex: 3 },
  aside: { flex: 2, gap: Tokens.space.md },
  row: { flexDirection: "row", gap },
  week: { gap },
  // A month's name is wider than its week.
  monthName: { position: "absolute", left: 0 },
  pressable: { cursor: "pointer" },
  closed: { alignItems: "center", justifyContent: "center" },
  dot: { width: 5, height: 5, borderRadius: 3 },
  fill: { flex: 1, overflow: "hidden" },
  unsigned: { position: "absolute", left: 5, right: 5, bottom: 5, height: 2, borderRadius: 1 },
  exam: { position: "absolute", top: -7, right: -6 },
  examMark: {
    width: 16,
    height: 16,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
  },
  mark: { color: "#FFFFFF", fontSize: 12, lineHeight: 16, fontWeight: "900" },
  key: {
    flexDirection: "row",
    flexWrap: "wrap",
    // All three on one line of a phone 390 points wide.
    columnGap: Tokens.space.md,
    rowGap: Tokens.space.xs,
  },
  keyPart: { flexDirection: "row", alignItems: "center", gap: Tokens.space.xs },
  keyMark: { height: usual, justifyContent: "center" },
  keyFill: { width: usual, height: usual },
  chosen: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: 72,
    cursor: "pointer",
  },
  words: { flex: 1 },
});
