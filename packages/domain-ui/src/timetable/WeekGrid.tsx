import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import {
  Pressable,
  type StyleProp,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from "react-native";

import { DateText } from "../calendar/DateText.ts";
import type { AgendaItem } from "./AgendaItem.ts";
import { Spoken } from "./Spoken.ts";
import { StandFoot } from "./StandFoot.tsx";
import type { WeekItem } from "./WeekItem.ts";

export interface WeekGridProps {
  readonly week: WeekItem.Week;
  /**
   * Full subject names, and teacher and room on one line with the change's note under them. Phones
   * get short names and a line each (D105), which is what fits about 55 points.
   */
  readonly wide: boolean;
  /** The Stand in the card's foot, once it is old. */
  readonly stand?: AgendaItem.Stand | undefined;
  /** Opens a lesson. Without it, cells open nothing. */
  readonly onOpen?: ((id: string) => void) | undefined;
}

const minute = 60_000;

// Cells grow with the text size up to this, as their text does, so a single period keeps two lines.
const { maxScale } = Tokens.type.caption;

// A week without lessons, or with closures, unpublished or expired days, is at least this tall.
const emptyHeight = 280;

// Room above the first start and below the last end, for the first label and the cells' shadows.
const edge = 6;

// Between the card's edge and the columns.
const inset = Tokens.space.sm;

/**
 * Legacy's week: a column per day with time running down in proportion, a coloured cell per lesson,
 * today's column tinted with the line at now, and what legacy never had: the changes as notes,
 * Entfall struck in red, the school's closures and the days it hasn't published yet.
 */
export function WeekGrid({ week, wide, stand, onOpen }: WeekGridProps) {
  const { color } = Theme.useTheme();
  const scale = Math.min(Math.max(useWindowDimensions().fontScale, 1), maxScale);
  const columns = week.days.length;
  // Wide enough for "08:00" at the text's scale.
  const gutter = (wide ? 52 : 36) * scale;
  const hours = week.hours;

  const y = (time: number) => (hours === undefined ? 0 : ((time - hours.start) / minute) * scale);

  const drawn =
    hours === undefined ? emptyHeight : ((hours.end - hours.start) / minute) * scale + 2 * edge;

  // A closure's or an old day's words need room even beside a short day of lessons.
  const height = week.spans.length > 0 ? Math.max(drawn, emptyHeight) : drawn;

  const across = (from: number, to: number) => ({
    left: `${String((from / columns) * 100)}%` as const,
    width: `${String(((to - from + 1) / columns) * 100)}%` as const,
  });

  return (
    <Card>
      <View style={[styles.head, { paddingLeft: gutter + inset }]}>
        {week.days.map((day) => (
          <View
            key={day.id}
            style={[styles.day, day.today ? { backgroundColor: color.accent } : null]}
          >
            <Text
              variant="footnote"
              style={{ color: day.today ? color.onAccent : color.inkSoft }}
              numberOfLines={1}
            >
              {wide ? day.long : day.short}
            </Text>
            <Text variant="headline" style={{ color: day.today ? color.onAccent : color.ink }}>
              {day.date}
            </Text>
          </View>
        ))}
      </View>
      <View style={[styles.body, { height }]}>
        <View style={{ width: gutter }}>
          {labels(hours?.labels ?? [], y).map((time) => (
            <Text
              key={time}
              variant="caption"
              weight="semibold"
              style={[styles.label, { top: edge + y(time) - 8, color: color.inkSoft }]}
            >
              {DateText.time(time)}
            </Text>
          ))}
        </View>
        <View style={styles.columns}>
          {(hours?.labels ?? []).map((time) => (
            <View
              key={time}
              style={[styles.line, { top: edge + y(time), backgroundColor: color.hairline }]}
            />
          ))}
          {week.days.map((day, index) =>
            day.today ? (
              <View
                key={day.id}
                style={[styles.today, across(index, index), { backgroundColor: color.accentTint }]}
              />
            ) : null,
          )}
          {week.cells.map((cell) => (
            <View
              key={cell.id}
              style={[
                styles.slot,
                {
                  top: edge + y(cell.start),
                  height: y(cell.end) - y(cell.start),
                  left: `${String(((cell.day + cell.lane / cell.lanes) / columns) * 100)}%`,
                  width: `${String((1 / columns / cell.lanes) * 100)}%`,
                },
              ]}
            >
              <LessonCell
                cell={cell}
                day={week.days[cell.day]?.long ?? ""}
                wide={wide}
                tall={y(cell.end) - y(cell.start) >= 64 * scale}
                onOpen={onOpen}
              />
            </View>
          ))}
          {week.spans.map((span) => (
            <View
              key={`${span.kind}-${String(span.from)}`}
              style={[styles.spanSlot, across(span.from, span.to)]}
            >
              <View
                accessible
                style={[
                  styles.span,
                  span.kind === "closure"
                    ? { backgroundColor: color.accentTint, borderColor: color.hairline }
                    : [styles.unpublished, { borderColor: color.inkSoft }],
                ]}
              >
                <SpanText span={span} upright={!wide && span.from === span.to} length={height} />
              </View>
            </View>
          ))}
          {week.now === undefined ? null : (
            <View
              style={[
                styles.now,
                across(week.now.day, week.now.day),
                { top: edge + y(week.now.time) - 1 },
              ]}
            >
              <View style={[styles.nowLine, { backgroundColor: color.accent }]} />
              <View style={[styles.nowDot, { backgroundColor: color.accent }]} />
            </View>
          )}
        </View>
      </View>
      {stand === undefined ? null : <StandFoot stand={stand} />}
    </Card>
  );
}

/** The labels that don't run into the one above, when a lesson starts minutes after another. */
const labels = (times: ReadonlyArray<number>, y: (time: number) => number) => {
  const kept: Array<number> = [];

  for (const time of times) {
    const last = kept.at(-1);

    if (last === undefined || y(time) - y(last) >= 16) kept.push(time);
  }

  return kept;
};

function LessonCell({
  cell,
  day,
  wide,
  tall,
  onOpen,
}: {
  readonly cell: WeekItem.Cell;
  readonly day: string;
  readonly wide: boolean;
  /** Room for three lines on a phone, or two and a note under them from 768 points on. */
  readonly tall: boolean;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const { color, subject } = Theme.useTheme();
  const off = cell.off !== undefined;
  const label = `${day}, ${Spoken.lesson(cell)}`;
  const ink = off ? color.danger : "#FFFFFF";
  const name = wide ? cell.subject : cell.short;

  // Which of the cell's details the change replaced, if either.
  const changed =
    cell.teacher?.was === undefined
      ? cell.room?.was === undefined
        ? undefined
        : "room"
      : "teacher";

  const changedRoom = changed === "room";
  const changedTo = (changedRoom ? cell.room?.now : cell.teacher?.now) ?? "";

  // On a phone the note says the new teacher or room; from 768 points on the details line does.
  const note =
    cell.note === undefined
      ? undefined
      : !wide && changed !== undefined && changedTo !== ""
        ? changedTo
        : cell.note;

  // On a phone a tall cell writes the note in place of its changed line, so the text above places
  // it at any text size; from 768 points on it goes under the lines. A short cell writes it in its
  // second line, unless from 768 points on the details line already shows the change.
  const rows: ReadonlyArray<Row> = off
    ? [{ kind: "text", key: "off", text: cell.off ?? "" }]
    : wide
      ? tall || note === undefined || changed !== undefined
        ? [{ kind: "details" }]
        : [{ kind: "note", text: note }]
      : tall
        ? [
            changed === "teacher" && note !== undefined
              ? { kind: "note", text: note }
              : { kind: "text", key: "teacher", text: cell.teacher?.now ?? "" },
            changedRoom && note !== undefined
              ? { kind: "note", text: note }
              : { kind: "text", key: "room", text: cell.room?.now ?? "" },
          ]
        : note === undefined
          ? [{ kind: "text", key: "room", text: cell.room?.now ?? "" }]
          : [{ kind: "note", text: note }];

  const floating =
    !tall || off || note === undefined || (!wide && changed !== undefined)
      ? undefined
      : styles.noteLow;

  const content = (
    <>
      <View
        style={[
          styles.fill,
          off
            ? [styles.off, { backgroundColor: color.dangerTint, borderColor: color.danger }]
            : { backgroundColor: subject[cell.mark.slot].fill },
        ]}
      >
        <View style={styles.name}>
          <Text
            variant={wide ? "subhead" : "caption"}
            weight="bold"
            maxFontSizeMultiplier={maxScale}
            numberOfLines={1}
            ellipsizeMode="clip"
            style={{ color: ink }}
          >
            {name}
          </Text>
          {off ? <View style={[styles.strike, { backgroundColor: ink }]} /> : null}
        </View>
        {rows.map((row) =>
          row.kind === "details" ? (
            <WideDetails key="details" cell={cell} />
          ) : row.kind === "note" ? (
            <Note key="note" text={row.text} style={styles.noteInLine} />
          ) : (
            <Text
              key={row.key}
              variant="caption2"
              maxFontSizeMultiplier={maxScale}
              numberOfLines={1}
              ellipsizeMode="clip"
              style={{ color: ink }}
            >
              {row.text === "" ? " " : row.text}
            </Text>
          ),
        )}
      </View>
      {floating === undefined || note === undefined ? null : (
        <Note text={note} style={[styles.note, floating]} />
      )}
      {cell.exam === undefined ? null : (
        <View style={[styles.exam, { backgroundColor: color.warning, borderColor: color.surface }]}>
          <Icon name="edit" color={color.surface} size={11} />
        </View>
      )}
      {cell.homework === true ? (
        <View
          style={[
            styles.homework,
            cell.exam === undefined ? null : styles.besideExam,
            { backgroundColor: color.homework, borderColor: color.surface },
          ]}
        />
      ) : null}
    </>
  );

  return onOpen === undefined ? (
    <View accessible accessibilityLabel={label} style={styles.cell}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => onOpen(cell.id)}
      style={({ pressed }) => [styles.cell, styles.pressable, pressed ? styles.pressed : null]}
    >
      {content}
    </Pressable>
  );
}

/** A line of a cell under its subject. */
type Row =
  | { readonly kind: "text"; readonly key: string; readonly text: string }
  | { readonly kind: "details" }
  | { readonly kind: "note"; readonly text: string };

/** The yellow note of a change (D76), stuck on the cell or written in its line. */
function Note({ text, style }: { readonly text: string; readonly style: StyleProp<ViewStyle> }) {
  const { color } = Theme.useTheme();

  return (
    <View style={[styles.notePaper, { backgroundColor: color.note }, style]}>
      <Text
        variant="caption"
        maxFontSizeMultiplier={maxScale}
        numberOfLines={1}
        style={{ color: color.noteInk }}
      >
        {text}
      </Text>
    </View>
  );
}

/**
 * "Voss Brandt · A101" on one line from 768 points on: what changed first, its new value before
 * the struck old one, so a narrow column clips what didn't change.
 */
function WideDetails({ cell }: { readonly cell: WeekItem.Cell }) {
  const parts = [
    { named: cell.teacher, key: "teacher" },
    { named: cell.room, key: "room" },
  ].flatMap(({ named, key }) => (named === undefined ? [] : [{ named, key }]));

  // A room change leads only when the teacher stayed.
  const ordered =
    cell.room?.was !== undefined && cell.teacher?.was === undefined ? [...parts].reverse() : parts;

  return (
    <Text
      variant="footnote"
      maxFontSizeMultiplier={maxScale}
      numberOfLines={1}
      ellipsizeMode="clip"
      style={styles.onFill}
    >
      {ordered.map(({ named, key }, index) => (
        <Text key={key} variant="footnote" maxFontSizeMultiplier={maxScale} style={styles.onFill}>
          {index === 0 ? null : " · "}
          {named.was === undefined ? (
            named.now
          ) : (
            <>
              {named.now === "" ? null : (
                <Text
                  variant="footnote"
                  weight="bold"
                  maxFontSizeMultiplier={maxScale}
                  style={styles.onFill}
                >
                  {`${named.now} `}
                </Text>
              )}
              <Text
                variant="footnote"
                maxFontSizeMultiplier={maxScale}
                style={[styles.onFill, styles.struck]}
              >
                {named.was}
              </Text>
            </>
          )}
        </Text>
      ))}
    </Text>
  );
}

/**
 * A closure's name and last day, "Noch nicht veröffentlicht", or why an old day is empty. In a
 * single column of a phone it runs upwards along the column, which is `length` tall.
 */
function SpanText({
  span,
  upright,
  length,
}: {
  readonly span: WeekItem.Span;
  readonly upright: boolean;
  readonly length: number;
}) {
  const { color } = Theme.useTheme();

  const text =
    span.kind === "closure" ? (
      <>
        <Text variant="headline" weight="bold" style={[styles.centred, { color: color.ink }]}>
          {span.name}
        </Text>
        <Text variant="footnote" style={[styles.centred, { color: color.inkSoft }]}>
          {span.until}
        </Text>
      </>
    ) : (
      <Text variant="footnote" style={[styles.centred, { color: color.inkSoft }]}>
        {span.kind === "unpublished"
          ? "Noch nicht veröffentlicht"
          : "Ältere Stunden hebt Studienbuch nicht auf."}
      </Text>
    );

  // Laid out as wide as the column is tall, then turned: a turn moves nothing in the layout.
  return upright ? (
    <View style={[styles.upright, { width: length - 2 * Tokens.space.md }]}>{text}</View>
  ) : (
    text
  );
}

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    paddingTop: Tokens.space.sm,
    paddingRight: inset,
    paddingBottom: Tokens.space.xs,
  },
  day: {
    flex: 1,
    alignItems: "center",
    marginHorizontal: Tokens.space.xxs,
    paddingVertical: Tokens.space.xs,
    borderRadius: 14,
  },
  body: { flexDirection: "row", marginHorizontal: inset, marginBottom: Tokens.space.sm },
  label: { position: "absolute", left: 0 },
  columns: { flex: 1 },
  line: { position: "absolute", left: -4, right: 0, height: StyleSheet.hairlineWidth },
  today: { position: "absolute", top: 0, bottom: 0, borderRadius: Tokens.radius.cell },
  slot: { position: "absolute", padding: Tokens.space.xxs },
  cell: { flex: 1 },
  pressable: { cursor: "pointer" },
  pressed: { opacity: 0.8 },
  fill: {
    flex: 1,
    borderRadius: Tokens.radius.cell,
    paddingTop: Tokens.space.xxs,
    paddingLeft: Tokens.space.xs,
    paddingRight: 1,
    overflow: "hidden",
  },
  off: { borderWidth: 1.5, borderStyle: "dashed" },
  struck: { textDecorationLine: "line-through", textDecorationStyle: "solid" },
  name: { alignSelf: "flex-start", maxWidth: "100%" },
  // React Native 0.88 paints Android's line-through at the font's own thickness, 0.6 dp at the
  // cell's 12 sp, lost in bold text of the same red; iOS and browsers draw about 1 pt. Once Android
  // draws that too, textDecorationLine can return. 56% is the middle of Nunito's x-height.
  strike: { position: "absolute", left: 0, right: 0, top: "56%", height: 1, marginTop: -0.5 },
  onFill: { color: "#FFFFFF" },
  note: { position: "absolute" },
  notePaper: {
    paddingHorizontal: Tokens.space.xs,
    paddingBottom: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 7,
    transform: [{ rotate: "-4deg" }],
    boxShadow: "0 2px 5px rgba(32, 55, 85, 0.22)",
  },
  noteLow: { right: -4, bottom: 6 },
  noteInLine: { alignSelf: "flex-start", marginTop: 1, marginLeft: -Tokens.space.xxs },
  // The amber of the exam's pill on the Übersicht, with its pencil.
  exam: {
    position: "absolute",
    top: -4,
    right: -4,
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  homework: {
    position: "absolute",
    top: -3,
    right: -3,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
  besideExam: { right: 12 },
  spanSlot: { position: "absolute", top: 0, bottom: 0, padding: Tokens.space.xxs },
  span: {
    flex: 1,
    borderRadius: 12,
    borderWidth: 1.5,
    alignItems: "center",
    justifyContent: "center",
    padding: Tokens.space.sm,
    overflow: "hidden",
  },
  unpublished: { borderStyle: "dashed" },
  centred: { textAlign: "center" },
  upright: { alignItems: "center", transform: [{ rotate: "-90deg" }] },
  // Over the cells, so taps on the line reach the lesson under it.
  now: {
    position: "absolute",
    height: 2,
    paddingHorizontal: Tokens.space.xxs,
    pointerEvents: "none",
  },
  nowLine: { flex: 1 },
  nowDot: { position: "absolute", left: -2, top: -4, width: 10, height: 10, borderRadius: 5 },
});
