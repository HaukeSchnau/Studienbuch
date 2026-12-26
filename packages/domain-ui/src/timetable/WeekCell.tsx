import { Icon, type IconName } from "@stu/ui/Icon";
import { Perch } from "@stu/ui/Perch";
import { Press } from "@stu/ui/Press";
import { SubjectBlob } from "@stu/ui/SubjectBlob";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { type ComponentRef, type RefObject, useRef } from "react";
import { StyleSheet, View, type ViewStyle } from "react-native";

import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { CellLine } from "./CellLine.tsx";
import { CellWords } from "./CellWords.ts";
import { LessonColors } from "./LessonColors.ts";
import { Spoken } from "./Spoken.ts";
import type { WeekItem } from "./WeekItem.ts";
import type { WeekLayout } from "./WeekLayout.ts";

export interface WeekCellProps {
  readonly cell: WeekItem.Cell;
  readonly day: WeekItem.Day;
  /**
   * How much its column says: the usual short name and room, everything in a weekday that has
   * grown, or the sticker alone in the narrow columns beside that.
   */
  readonly says: "usual" | "everything" | "sticker";
  /** Its column's width, once that has settled. */
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly shade: WeekLayout.Shade | undefined;
  /** Its sheet is open beside the week. */
  readonly chosen: boolean;
  readonly onOpen: ((id: string) => void) | undefined;
}

/**
 * A lesson in a phone's week: its sticker, its name and its room, or what changed about it on a
 * yellow note. The teacher is in its label, on its sheet and in a grown weekday.
 */
export function WeekCell({
  cell,
  day,
  says,
  width,
  height,
  scale,
  shade,
  chosen,
  onOpen,
}: WeekCellProps) {
  const { color } = Theme.useTheme();
  const place = useRef<ComponentRef<typeof View>>(null);
  const { fill, opacity, ink, letters } = LessonColors.useColors()(cell, day.today);
  const off = cell.off !== undefined;
  const label = `${day.long}, ${Spoken.lesson(cell)}`;
  const room = { width, height, scale };
  const usual = says === "usual" ? CellWords.of(cell, room) : undefined;
  const full = says === "everything" ? CellWords.inFull(cell, room) : undefined;
  const words = (usual ?? full)?.words;

  // Through its words, the line at now would read as a lesson that is off or a room that changed.
  const lined =
    shade?.toNow === true &&
    (words === undefined || shade.height <= words.top || shade.height >= words.bottom + edgeOfNow);

  const looks = { cell, ink, letters, place };

  const content = (
    <>
      <View
        style={[
          styles.fill,
          off ? [styles.off, { borderColor: color.fieldEdge }] : { backgroundColor: fill, opacity },
        ]}
      >
        {shade === undefined ? null : (
          <View style={[styles.shade, { height: shade.height }, lined ? styles.now : null]} />
        )}
      </View>
      {chosen ? <View style={[styles.fill, styles.chosen, { borderColor: color.ink }]} /> : null}
      {full !== undefined ? (
        <Everything {...looks} words={full} width={width} />
      ) : usual !== undefined ? (
        <Usual {...looks} words={usual} width={width} />
      ) : (
        <>
          <Art {...looks} size={Math.max(0, Math.min(28, width - 8, height - 6))} />
          <Badges
            pencil={cell.exam !== undefined}
            book={cell.homework === true}
            size={CellWords.badge.narrow}
          />
        </>
      )}
    </>
  );

  return onOpen === undefined ? (
    <View accessible accessibilityLabel={label} style={[styles.cell, { height }]}>
      {content}
    </View>
  ) : (
    <Press
      ref={place}
      accessibilityLabel={label}
      // Only there while a sheet can stand beside, so a phone's screen readers say nothing new.
      aria-expanded={chosen ? true : undefined}
      accessibilityRole="button"
      gives="cell"
      onPress={() => onOpen(cell.id)}
      style={[styles.cell, styles.pressable, { height }]}
    >
      {content}
    </Press>
  );
}

/** What each way of filling a cell draws with. */
interface Looks {
  readonly cell: WeekItem.Cell;
  readonly ink: string;
  readonly letters: string;
  /** The cell. */
  readonly place: RefObject<ComponentRef<typeof View> | null>;
}

/**
 * Words with the settled column's width. While the column still moves there, its edges uncover them,
 * where words as wide as the column would show as "Ma…" on the way.
 */
interface Words<A> extends Looks {
  readonly words: A;
  readonly width: number;
}

function Usual({ words, width, ...looks }: Words<CellWords.CellWords>) {
  const { cell, ink } = looks;
  const { sticker, name, beside, lines, pencil, book, leading } = words;

  return (
    <>
      <View style={[styles.usual, { width }]}>
        {sticker === undefined ? null : <Art {...looks} size={sticker} />}
        <View style={{ marginLeft: beside.left, marginRight: beside.right }}>
          <Name off={cell.off !== undefined} ink={ink} name={name} height={leading.name} />
        </View>
        {lines.map((line, index) => (
          <CellLine
            key={`${line.kind}-${String(index)}`}
            line={line}
            height={CellWords.isPaper(line) ? leading.paper : leading.line}
            ink={ink}
          />
        ))}
      </View>
      <Badges
        pencil={pencil}
        book={book}
        size={sticker === 40 ? CellWords.badge.usual : CellWords.badge.low}
      />
    </>
  );
}

function Everything({ words, width, ...looks }: Words<CellWords.Grown>) {
  const { cell, ink } = looks;
  const { sticker, name, rows, leading, badge } = words;

  const said = rows.flat().some(({ kind }) => kind === "exam");

  return (
    <>
      <View style={[styles.wide, { width }]}>
        <Art {...looks} size={sticker} />
        <View style={styles.words}>
          <Name off={cell.off !== undefined} ink={ink} name={name} height={leading.name} />
          {rows.map((row) => (
            <View key={row.map(({ kind, text }) => kind + text).join()} style={styles.row}>
              {row.map((line, place) => (
                <CellLine
                  key={`${line.kind}-${String(place)}`}
                  line={line}
                  height={CellWords.isPaper(line) ? leading.paper : leading.line}
                  ink={ink}
                />
              ))}
            </View>
          ))}
        </View>
      </View>
      <Badges
        pencil={cell.exam !== undefined && !said}
        book={cell.homework === true}
        size={badge}
      />
    </>
  );
}

/** A lesson's name, struck through when it is off. */
function Name({
  off,
  ink,
  name: { text, size },
  height,
}: {
  readonly off: boolean;
  readonly ink: string;
  readonly name: { readonly text: string; readonly size: number };
  readonly height: number;
}) {
  return (
    <View style={styles.name}>
      <Text
        variant="lesson"
        allowFontScaling={false}
        numberOfLines={1}
        style={{ color: ink, fontSize: size, lineHeight: height }}
      >
        {text}
      </Text>
      {off ? <View style={[styles.strike, { backgroundColor: ink }]} /> : null}
    </View>
  );
}

/** The subject's sticker, or its letters where it has none. */
function Art({ cell, letters, place, size }: Looks & { readonly size: number }) {
  const { color } = Theme.useTheme();
  const { id, mark, off } = cell;

  return (
    <Perch id={id} quiet={LessonColors.quiet(cell)} around={place}>
      {mark.art === undefined ? (
        <SubjectBlob
          drawing={undefined}
          label={mark.letters}
          tint={color.surface}
          ink={letters}
          seed={mark.seed}
          size={size}
        />
      ) : (
        <SubjectSticker art={mark.art} size={size} grey={off !== undefined} />
      )}
    </Perch>
  );
}

/** What waits for the student in a lesson, at its corners: an exam's pencil, and open homework. */
function Badges({
  pencil,
  book,
  size,
}: {
  readonly pencil: boolean;
  readonly book: boolean;
  readonly size: number;
}) {
  const { color } = Theme.useTheme();

  return (
    <>
      {pencil ? (
        <Badge icon="edit" fill={color.exam} glyph={color.onExam} size={size} style={styles.left} />
      ) : null}
      {book ? (
        <Badge
          icon="book"
          fill={color.homework}
          glyph={color.onHomework}
          size={size}
          style={styles.right}
        />
      ) : null}
    </>
  );
}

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
  // As wide as its column, also while that grows.
  cell: { width: "100%", alignItems: "center", justifyContent: "center", overflow: "hidden" },
  pressable: { cursor: "pointer", borderRadius: Tokens.radius.lesson },
  fill: {
    position: "absolute",
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: Tokens.radius.lesson,
    overflow: "hidden",
  },
  chosen: { borderWidth: 3 },
  off: { borderWidth: CellWords.outline, borderStyle: "dashed" },
  // The lesson running now is darker up to now, with a white line at this minute, or as a whole.
  shade: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    backgroundColor: "rgba(0, 0, 0, 0.26)",
  },
  now: { borderBottomWidth: edgeOfNow, borderBottomColor: "#FFFFFF" },
  name: { alignSelf: "flex-start" },
  // React Native 0.88 paints Android's line-through at the font's own thickness, 0.6 dp at the
  // cell's size, lost in bold text; iOS and browsers draw about 1 pt. Once Android draws that too,
  // textDecorationLine can return. 56% is the middle of Nunito's x-height.
  strike: { position: "absolute", left: 0, right: 0, top: "56%", height: 2, marginTop: -1 },
  usual: { alignItems: "center" },
  wide: {
    flexDirection: "row",
    alignItems: "center",
    gap: CellWords.inset.edge,
    paddingHorizontal: CellWords.inset.edge,
  },
  words: { alignItems: "flex-start" },
  row: { flexDirection: "row", alignItems: "center", gap: CellWords.inset.gap },
  badge: {
    position: "absolute",
    top: CellWords.badgeEdge,
    borderWidth: 2,
    borderColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
  },
  left: { left: CellWords.badgeEdge },
  right: { right: CellWords.badgeEdge },
});
