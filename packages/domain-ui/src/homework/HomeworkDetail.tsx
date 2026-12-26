import { BoxDrawing } from "@stu/ui/TickBox";
import { Checkable } from "@stu/ui/Checkable";
import { Drop, type Way } from "@stu/ui/Drop";
import { Hop } from "@stu/ui/Hop";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Push } from "@stu/ui/Push";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useChanged } from "@stu/ui/useChanged";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { keepFocusFor } from "@stu/ui/useKeptFocus";
import { useLargeFont } from "@stu/ui/useLargeText";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { StatusSticker } from "../status/StatusSticker.tsx";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import type { HomeworkItem } from "./HomeworkItem.ts";
import {
  HomeworkSheet,
  LaidDown,
  SheetText,
  SheetTitle,
  useLean,
  useSheetLines,
} from "./HomeworkSheet.tsx";
import type { Feel, From } from "./useHomeworkList.tsx";
import { useMarking } from "./useMarking.ts";

export interface HomeworkDetailProps {
  readonly detail: HomeworkItem.Detail;
  /** Marks it done, or opens it again. */
  readonly onMark: (done: boolean) => void;
  readonly onFeel: Feel;
  readonly onDelete: () => void;
  /** It was deleted and the sheet falls off the page, or it is done and flies off for the next. */
  readonly leaves: Way | undefined;
  /** The sheet is out of sight. */
  readonly onGone: () => void;
  /** Its photos, between the text and the box. */
  readonly children?: ReactNode;
  /** What a sheet beside its list has on itself, as the page has no bar for it. */
  readonly beside?: Beside | undefined;
}

export interface Beside {
  readonly onEdit: () => void;
  /** "Löschen" stands on the sheet, as below a page of half a window's height there is no room. */
  readonly low: boolean;
  /** Points the sheet is high at least, to fill its page. */
  readonly height: number;
  /** The student just chose it, so its title takes the focus. */
  readonly focuses: number | undefined;
}

/**
 * One homework as a sheet of paper on the blue: the subject and the date, what to do, and one big box.
 * The box, or pushing the sheet to the right, marks it done: the tick and the line draw themselves and
 * the sticker hops. The box of a done one opens it again.
 */
export function HomeworkDetail({
  detail,
  onMark,
  onFeel,
  onDelete,
  leaves,
  onGone,
  children,
  beside,
}: HomeworkDetailProps) {
  const { box, mark, layer } = useMarking({ detail, onMark, onFeel });
  const { lean, onLayout } = useLean();
  const { color } = Theme.useTheme();
  const gone = leaves !== undefined;
  const low = beside?.low === true;

  const remove = (on: "blue" | "paper") => (
    <Press
      accessibilityRole="button"
      accessibilityLabel="Hausaufgabe löschen"
      disabled={gone}
      onPress={onDelete}
      style={[styles.delete, on === "blue" ? styles.below : null, gone ? styles.gone : null]}
    >
      <Text
        variant="body"
        weight="heavy"
        style={[styles.deleteWord, on === "paper" ? { color: color.paperInk } : null]}
      >
        Löschen
      </Text>
    </Press>
  );

  return (
    <View>
      <LaidDown>
        <Drop falls={gone} way={leaves} onGone={onGone}>
          <View onLayout={onLayout}>
            <Push
              disabled={detail.done}
              turn={0.03 * lean}
              edge={Tokens.space.xl}
              onPass={(past) => onFeel(past ? "firm" : "tick")}
              onSwipe={() => mark(true)}
            >
              <HomeworkSheet
                head={<Head detail={detail} onEdit={gone ? undefined : beside?.onEdit} />}
                lean={lean}
                // Without a text, fewer lines stay empty.
                height={beside?.height ?? (detail.description === undefined ? 340 : undefined)}
              >
                <Words detail={detail} focuses={beside?.focuses} />
                {children}
                <View style={styles.rest} />
                <View style={low ? styles.foot : null}>
                  <DoneBox
                    box={box}
                    done={detail.done}
                    onPress={() => {
                      // The page closes once it is done, and its row in the list takes the focus over.
                      keepFocusFor(detail.id);
                      mark(!detail.done);
                    }}
                  />
                  {low ? remove("paper") : null}
                </View>
              </HomeworkSheet>
            </Push>
          </View>
        </Drop>
      </LaidDown>
      {low ? null : remove("blue")}
      {layer}
    </View>
  );
}

/** The sticker, and beside it the subject and the date. */
function Head({
  detail,
  onEdit,
}: {
  readonly detail: HomeworkItem.Detail;
  readonly onEdit: (() => void) | undefined;
}) {
  const { color, subject } = Theme.useTheme();
  const large = useLargeFont();
  // What was just ticked keeps its words.
  const changed = useChanged(detail.done);
  const finished = detail.done && !changed;

  const late = detail.late && !finished;
  const pencil = onEdit === undefined ? 0 : Tokens.layout.minTarget;
  const taken = pencil + (large ? 0 : art + Tokens.space.md - Tokens.space.xs);
  const due = finished ? detail.due : detail.dueDate;

  const facts = (
    <View
      accessible
      role="img"
      aria-label={`${detail.subject}, ${finished || detail.late ? "" : "Abgabe: "}${due}`}
      style={[large ? null : styles.head, onEdit === undefined ? null : styles.words]}
    >
      <View style={styles.sticker}>
        <Hop hops={changed && detail.done}>
          {detail.mark.art === undefined ? (
            <SubjectMarker mark={detail.mark} size={art} />
          ) : (
            <SubjectSticker art={detail.mark.art} size={art} />
          )}
        </Hop>
      </View>
      <View style={large ? null : styles.words}>
        <SheetText
          size={19}
          height={25}
          beside={taken}
          heavy
          color={subject[detail.mark.slot].text}
        >
          {detail.subject}
        </SheetText>
        <View style={styles.date}>
          {late ? <View style={styles.dot} /> : null}
          <View style={styles.words}>
            <SheetText
              size={17}
              height={24}
              beside={taken + (late ? dot + Tokens.space.sm : 0)}
              color={color.paperSoft}
            >
              {due}
            </SheetText>
          </View>
        </View>
      </View>
    </View>
  );

  return onEdit === undefined ? (
    facts
  ) : (
    <View style={styles.edited}>
      {facts}
      <Press
        accessibilityRole="button"
        accessibilityLabel="Bearbeiten"
        onPress={onEdit}
        style={styles.pencil}
      >
        <Icon name="edit" color={color.paperInk} size={26} />
      </Press>
    </View>
  );
}

function Words({
  detail,
  focuses,
}: {
  readonly detail: HomeworkItem.Detail;
  readonly focuses: number | undefined;
}) {
  const { color, subject } = Theme.useTheme();

  const title = (
    <SheetTitle struck={detail.done} pen={subject[detail.mark.slot].text}>
      {detail.title}
    </SheetTitle>
  );

  return (
    <>
      {focuses === undefined ? (
        title
      ) : (
        <Focused key={focuses} name={detail.title}>
          {title}
        </Focused>
      )}
      {detail.waiting ? (
        <View style={styles.waiting}>
          <StatusSticker status="waiting" size={22} />
          <View style={styles.words}>
            <SheetText size={16} color={color.paperSoft}>
              Wartet auf Netz
            </SheetText>
          </View>
        </View>
      ) : null}
      {detail.description === undefined ? null : (
        <SheetText color={color.paperInk}>{detail.description}</SheetText>
      )}
    </>
  );
}

/** A title that takes the focus as it appears, so a screen reader and Tab go on from it. */
function Focused({ name, children }: { readonly name: string; readonly children: ReactNode }) {
  const focus = useFocusOnMount();

  return (
    <View ref={focus} accessible accessibilityRole="header" accessibilityLabel={name} tabIndex={-1}>
      {children}
    </View>
  );
}

/** The page's one big thing to press. Its name begins with the word it shows, so voice control finds it. */
function DoneBox({
  box,
  done,
  onPress,
}: {
  /** The drawn box, which the confetti comes from. */
  readonly box: From;
  readonly done: boolean;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();
  const { scale, title } = useSheetLines();

  return (
    <Checkable
      kind="checkbox"
      checked={done}
      label={done ? "Erledigt" : "Fertig? Als erledigt markieren"}
      onPress={onPress}
      style={() => styles.box}
    >
      {/* Android measures no view it may leave out. */}
      <View ref={box} collapsable={false}>
        <BoxDrawing checked={done} color={color.paperInk} tickColor={color.paperAccent} size={52} />
      </View>
      <SheetText size={Math.min(25, title / scale)} heavy color={color.paperInk}>
        {done ? "Erledigt" : "Fertig?"}
      </SheetText>
    </Checkable>
  );
}

const art = 56;

const dot = 10;

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  // The drawings leave a little air around themselves, so the sticker's edge stands over the words.
  sticker: { alignSelf: "flex-start", marginLeft: -Tokens.space.xs },
  words: { flex: 1 },
  date: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  dot: {
    width: dot,
    height: dot,
    borderRadius: dot / 2,
    backgroundColor: "#FFC531",
    boxShadow: "0 0 0 2px #8D5703",
  },
  waiting: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  rest: { flexGrow: 1, minHeight: Tokens.space.lg },
  box: {
    alignSelf: "flex-start",
    maxWidth: "100%",
    flexDirection: "row",
    // The largest text goes below the box.
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Tokens.space.md,
    minHeight: 64,
    paddingRight: Tokens.space.lg,
    marginLeft: -Tokens.space.xs,
  },
  edited: { flexDirection: "row", alignItems: "flex-start" },
  // Its glyph stands on the sheet's margin.
  pencil: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    marginTop: -Tokens.space.sm,
    marginRight: -Tokens.space.md,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  foot: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
  },
  below: { alignSelf: "center", marginTop: Tokens.space.md },
  delete: {
    justifyContent: "center",
    minHeight: Tokens.layout.minTarget,
    paddingHorizontal: Tokens.space.lg,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  gone: { opacity: 0 },
  deleteWord: { color: "#FFFFFF", textDecorationLine: "underline" },
});
