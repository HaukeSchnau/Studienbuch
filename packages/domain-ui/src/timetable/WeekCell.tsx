import { Icon, type IconName } from "@stu/ui/Icon";
import { SubjectBlob } from "@stu/ui/SubjectBlob";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { CellWords } from "./CellWords.ts";
import { LessonColors } from "./LessonColors.ts";
import { Spoken } from "./Spoken.ts";
import type { WeekItem } from "./WeekItem.ts";

/**
 * A lesson in a phone's week: its sticker, its short name and its room, or what changed about it on
 * a yellow note. The teacher is in its label and on its sheet.
 */
export function WeekCell({
  cell,
  day,
  width,
  height,
  scale,
  gone,
  onOpen,
}: {
  readonly cell: WeekItem.Cell;
  readonly day: WeekItem.Day;
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  /** How much of the lesson running now is over, in points from its top. */
  readonly gone: number | undefined;
  readonly onOpen: ((id: string) => void) | undefined;
}) {
  const { color } = Theme.useTheme();
  const { fill, opacity, ink, letters } = LessonColors.useColors()(cell, day.today);
  const off = cell.off !== undefined;

  const { sticker, name, beside, lines, pencil, leading, words } = CellWords.of(cell, {
    width,
    height,
    scale,
  });

  // Through its words, the line at now would read as a lesson that is off or a room that changed.
  const struck = gone !== undefined && gone > words.top && gone < words.bottom + edgeOfNow;

  const label = `${day.long}, ${Spoken.lesson(cell)}`;
  const badge = sticker === 40 ? CellWords.badge.usual : CellWords.badge.low;
  const place = [styles.cell, { width, height }];

  const content = (
    <>
      <View
        style={[
          styles.fill,
          off ? [styles.off, { borderColor: color.fieldEdge }] : { backgroundColor: fill, opacity },
        ]}
      >
        {gone === undefined ? null : (
          <View style={[styles.gone, { height: gone }, struck ? null : styles.now]} />
        )}
      </View>
      {sticker === undefined ? null : (
        // Letters are quiet by their colour alone: paler still, nobody could read them.
        <View
          style={
            cell.mark.art === undefined
              ? null
              : off
                ? styles.offArt
                : cell.phase === "past"
                  ? styles.pastArt
                  : null
          }
        >
          {cell.mark.art === undefined ? (
            <SubjectBlob
              drawing={undefined}
              label={cell.mark.letters}
              tint={color.surface}
              ink={letters}
              seed={cell.mark.seed}
              size={sticker}
            />
          ) : (
            <SubjectSticker art={cell.mark.art} size={sticker} grey={off} />
          )}
        </View>
      )}
      <View style={{ marginLeft: beside.left, marginRight: beside.right }}>
        <Text
          variant="lesson"
          allowFontScaling={false}
          numberOfLines={1}
          style={{ color: ink, fontSize: name.size, lineHeight: leading.name }}
        >
          {name.text}
        </Text>
        {off ? <View style={[styles.strike, { backgroundColor: ink }]} /> : null}
      </View>
      {lines.map(({ kind, text, size }, index) =>
        kind === "note" || kind === "exam" ? (
          <View
            key={`${kind}-${String(index)}`}
            style={
              kind === "note"
                ? [styles.note, { backgroundColor: color.note }]
                : [styles.exam, { backgroundColor: color.warning, borderColor: color.surface }]
            }
          >
            <Text
              variant="lessonNote"
              allowFontScaling={false}
              numberOfLines={1}
              style={{
                color: kind === "note" ? color.noteInk : color.surface,
                fontSize: size,
                lineHeight: leading.paper - 4,
              }}
            >
              {text}
            </Text>
          </View>
        ) : (
          <Text
            key={`${kind}-${String(index)}`}
            variant={kind === "off" ? "lesson" : "lessonRoom"}
            allowFontScaling={false}
            numberOfLines={1}
            style={{
              color: kind === "off" ? color.danger : ink,
              fontSize: size,
              lineHeight: leading.line,
            }}
          >
            {text}
          </Text>
        ),
      )}
      {pencil ? (
        <Badge
          icon="edit"
          fill={color.warning}
          glyph={color.surface}
          size={badge}
          style={styles.left}
        />
      ) : null}
      {cell.homework === true ? (
        <Badge
          icon="book"
          fill={color.homework}
          glyph={color.onHomework}
          size={badge}
          style={styles.right}
        />
      ) : null}
    </>
  );

  return onOpen === undefined ? (
    <View accessible accessibilityLabel={label} style={place}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      onPress={() => onOpen(cell.id)}
      style={({ pressed }) => [place, styles.pressable, pressed ? styles.pressed : null]}
    >
      {content}
    </Pressable>
  );
}

/** What waits for the student in a lesson, at a corner: open homework, or an exam. */
function Badge({
  icon,
  fill,
  glyph,
  size,
  style,
}: {
  readonly icon: IconName;
  readonly fill: string;
  readonly glyph: string;
  readonly size: number;
  readonly style: ViewStyle;
}) {
  return (
    <View
      style={[
        styles.badge,
        style,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: fill },
      ]}
    >
      <Icon name={icon} color={glyph} size={size - 8} />
    </View>
  );
}

/** The line at now. */
const edgeOfNow = 2;

const styles = StyleSheet.create({
  cell: { alignItems: "center", justifyContent: "center" },
  pressable: { cursor: "pointer", borderRadius: Tokens.radius.lesson },
  pressed: { transform: [{ scale: 0.94 }] },
  fill: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: Tokens.radius.lesson,
    overflow: "hidden",
  },
  off: { borderWidth: CellWords.outline, borderStyle: "dashed" },
  // The lesson running now is darker up to now, with a white line at this minute.
  gone: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0, 0, 0, 0.26)",
  },
  now: { borderBottomWidth: edgeOfNow, borderBottomColor: "#FFFFFF" },
  offArt: { opacity: 0.55 },
  pastArt: { opacity: 0.6 },
  // React Native 0.88 paints Android's line-through at the font's own thickness, 0.6 dp at the
  // cell's size, lost in bold text; iOS and browsers draw about 1 pt. Once Android draws that too,
  // textDecorationLine can return. 56% is the middle of Nunito's x-height.
  strike: { position: "absolute", left: 0, right: 0, top: "56%", height: 2, marginTop: -1 },
  note: {
    paddingHorizontal: CellWords.padding.paper,
    paddingBottom: 1,
    marginTop: 1,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
    borderBottomLeftRadius: 2,
    borderBottomRightRadius: 7,
    transform: [{ rotate: "-3deg" }],
    boxShadow: "0 2px 3px rgba(32, 55, 85, 0.18)",
  },
  // Straight and round, so it never reads as the note of a change.
  exam: {
    marginTop: 1,
    paddingHorizontal: CellWords.padding.paper,
    borderRadius: Tokens.radius.pill,
    borderWidth: CellWords.pillEdge,
  },
  badge: {
    position: "absolute",
    top: 3,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  left: { left: 3 },
  right: { right: 3 },
});
