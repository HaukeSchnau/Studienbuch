import { Hop } from "@stu/ui/Hop";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { SwipeRow } from "@stu/ui/SwipeRow";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { TickBox } from "@stu/ui/TickBox";
import { Tokens } from "@stu/ui/Tokens";
import { useChanged } from "@stu/ui/useChanged";
import { useKeptFocus } from "@stu/ui/useKeptFocus";
import { useLargeFont } from "@stu/ui/useLargeText";
import type { CivilTime } from "@stu/core";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { StatusSticker } from "../status/StatusSticker.tsx";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { Due } from "./Due.ts";
import { HomeworkName } from "./HomeworkName.tsx";
import { HomeworkItem } from "./HomeworkItem.ts";
import { HomeworkPhoto } from "./HomeworkPhoto.ts";
import type { From } from "./useHomeworkList.tsx";

export interface TickRowProps {
  readonly source: HomeworkItem.Source;
  readonly today: CivilTime.PlainDate;
  /** The part of the page it stands in, which its heading names. */
  readonly group: HomeworkItem.Group;
  /** Whether that heading stands above it, as on homework's own page. */
  readonly headed: boolean;
  /** It just joined the list, and its sticker hops. */
  readonly lands: boolean;
  /** Its box was tapped, or the row swiped, with the box to throw confetti from. */
  readonly onTick: (item: HomeworkItem.Item, from: From) => void;
  /** A swipe passed the point that counts, or went back before it. */
  readonly onPass: (past: boolean) => void;
  /** Opens the homework's page. Absent where there is none, as on the landing page. */
  readonly onOpen?: ((id: string) => void) | undefined;
  /** Its sheet lies beside the list. `undefined` where no sheet does. */
  readonly chosen?: boolean | undefined;
}

/**
 * One homework on the blue: the box, the sticker, what to do and when it is due. The box or a swipe
 * to the right marks it done: the tick and the line draw themselves and the sticker hops. A tap on
 * the rest opens the homework. The box of a done one opens it again.
 */
export function TickRow({
  source,
  today,
  group,
  headed,
  lands,
  onTick,
  onPass,
  onOpen,
  chosen,
}: TickRowProps) {
  const { color } = Theme.useTheme();
  const { control, item: row } = useKeptFocus(source.id);

  // The narrowest phone still has room beside the sticker.
  const large = useLargeFont();
  const item = HomeworkItem.make(source, today);
  const hops = useChanged(item.done) && item.done;
  const more = source.description !== undefined;
  const photos = source.photos?.length ?? 0;
  // A row that was just ticked keeps its words until it leaves.
  const open = group !== "Erledigt" || source.doneOn === undefined;
  const presses = open && Due.isPressing(source.dueOn, today);

  const when =
    open || source.doneOn === undefined
      ? Due.brief(source, today, headed)
      : Due.doneBrief(source.doneOn, today);

  const tick = () => onTick(item, control.ref);

  const sticker = (
    <View style={item.done ? styles.dimmed : null}>
      <Hop hops={hops || lands}>
        {item.mark.art === undefined ? (
          <SubjectMarker mark={item.mark} size={art} light />
        ) : (
          <SubjectSticker art={item.mark.art} size={art} />
        )}
      </Hop>
    </View>
  );

  const words = (
    <>
      {large ? null : sticker}
      <View style={large ? null : styles.text}>
        <HomeworkName struck={item.done} pen={white} style={styles.white}>
          {item.title}
        </HomeworkName>
        <View style={styles.due}>
          <View style={styles.when}>
            {presses ? (
              <OnLine>
                <View style={[styles.dot, { backgroundColor: color.panelMark }]} />
              </OnLine>
            ) : null}
            <Text
              variant="subhead"
              weight={presses ? "heavy" : "bold"}
              style={[styles.white, styles.whenWords]}
            >
              {when === undefined ? item.short : `${item.short}, ${when}`}
            </Text>
            {more || photos > 0 ? (
              <OnLine last>
                {more ? <Icon name="lines" color={white} size={18} /> : null}
                {photos > 0 ? <Icon name="photo" color={white} size={18} /> : null}
              </OnLine>
            ) : null}
          </View>
          {item.waiting ? (
            <View style={styles.waiting}>
              <StatusSticker status="waiting" size={18} />
              <Text variant="footnote" weight="bold" style={styles.white}>
                Wartet auf Netz
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </>
  );

  return (
    <SwipeRow
      disabled={item.done}
      onPass={onPass}
      onSwipe={tick}
      under={
        <View style={[styles.band, { backgroundColor: color.panelBand }]}>
          <Text variant="callout" weight="heavy" style={styles.white}>
            Erledigt
          </Text>
        </View>
      }
      style={{ backgroundColor: color.panel }}
    >
      <View ref={row} style={[styles.row, large ? styles.lines : null]}>
        {/* Darker than the page, so the white words read better on it, not worse. */}
        {chosen === true ? (
          <View style={[styles.chosen, { backgroundColor: color.panelBand }]} />
        ) : null}
        <View style={large ? styles.lead : styles.tall}>
          <TickBox
            checked={item.done}
            onChange={tick}
            label={`${item.subject}: ${item.title}`}
            color={white}
            size={box}
            fills={!large}
            kept={control}
          />
          {large ? sticker : null}
        </View>
        {onOpen === undefined ? (
          <View style={[styles.open, large ? styles.stacked : null]}>{words}</View>
        ) : (
          <Press
            accessibilityRole="button"
            accessibilityLabel={`${item.subject}: ${item.title}, ${item.due}${more ? ", mit Beschreibung" : ""}${HomeworkPhoto.spoken(photos)}`}
            // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
            aria-pressed={chosen}
            accessibilityState={chosen === undefined ? undefined : { selected: chosen }}
            onPress={() => onOpen(item.id)}
            style={[styles.open, styles.press, large ? styles.stacked : null]}
          >
            {words}
          </Press>
        )}
      </View>
    </SwipeRow>
  );
}

/** A mark beside words that may take two lines: in the middle of their first, or of their `last`. */
function OnLine({
  last = false,
  children,
}: {
  readonly last?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <View aria-hidden style={[styles.mark, last ? styles.atEnd : null]}>
      {/* As tall as one line of the words, at any text size. */}
      <Text variant="subhead" style={styles.noWidth}>
        {" "}
      </Text>
      {children}
    </View>
  );
}

// The blue is dark in both schemes, so its text is white.
const white = "#FFFFFF";

const dot = 9;

const art = 40;

const box = 34;

/** The drawn box, not the square around it, stands on the margin. */
const start = Tokens.layout.margin - Tokens.space.xs;

const styles = StyleSheet.create({
  band: { flex: 1, justifyContent: "center", paddingLeft: Tokens.layout.margin },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: 66,
    paddingLeft: start,
    paddingRight: Tokens.layout.margin,
  },
  chosen: {
    position: "absolute",
    top: 0,
    bottom: 0,
    left: Tokens.space.sm,
    right: Tokens.space.sm,
    borderRadius: Tokens.radius.lesson,
  },
  // At large text the sticker stands beside the box, and the words take the whole width below.
  lines: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: Tokens.space.xs,
    paddingVertical: Tokens.space.md,
  },
  // VoiceOver reads by where things start, so the box starts no lower than a title of two lines.
  tall: { flexDirection: "row", alignSelf: "stretch" },
  lead: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md, height: art },
  open: {
    flex: 1,
    minHeight: Tokens.layout.minTarget,
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingVertical: Tokens.space.sm,
    borderRadius: Tokens.radius.cell,
  },
  press: { cursor: "pointer" },
  stacked: {
    flexGrow: 0,
    flexShrink: 0,
    flexBasis: "auto",
    flexDirection: "column",
    alignItems: "stretch",
    paddingVertical: 0,
  },
  text: { flex: 1, minWidth: 0 },
  white: { color: white },
  due: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Tokens.space.sm,
  },
  // The dot and the signs belong to the words: where those take two lines, they stay beside them.
  when: { flexDirection: "row", gap: Tokens.space.sm, maxWidth: "100%" },
  mark: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: Tokens.space.sm,
  },
  atEnd: { alignSelf: "flex-end" },
  noWidth: { width: 0, marginRight: -Tokens.space.sm },
  whenWords: { flexShrink: 1 },
  dot: { width: dot, height: dot, borderRadius: dot / 2 },
  waiting: { flexDirection: "row", alignItems: "center", gap: Tokens.space.xxs },
  // Only the art: opacity would take the text below 4.5:1.
  dimmed: { opacity: 0.6 },
});
