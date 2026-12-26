import { BoxDrawing } from "@stu/ui/TickBox";
import { Checkable } from "@stu/ui/Checkable";
import { Drop } from "@stu/ui/Drop";
import { Hop } from "@stu/ui/Hop";
import { Press } from "@stu/ui/Press";
import { Push } from "@stu/ui/Push";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useChanged } from "@stu/ui/useChanged";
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
  /** It was deleted: the sheet falls off the page. */
  readonly falls: boolean;
  /** The sheet has fallen. */
  readonly onGone: () => void;
  /** Its photos, between the text and the box. */
  readonly children?: ReactNode;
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
  falls,
  onGone,
  children,
}: HomeworkDetailProps) {
  const { box, mark, layer } = useMarking({ detail, onMark, onFeel });
  const { lean, onLayout } = useLean();

  return (
    <View>
      <LaidDown>
        <Drop falls={falls} onGone={onGone}>
          <View onLayout={onLayout}>
            <Push
              disabled={detail.done}
              turn={0.03 * lean}
              edge={Tokens.space.xl}
              onPass={(past) => onFeel(past ? "firm" : "tick")}
              onSwipe={() => mark(true)}
            >
              <HomeworkSheet
                head={<Head detail={detail} />}
                lean={lean}
                // Without a text, fewer lines stay empty.
                height={detail.description === undefined ? 340 : undefined}
              >
                <Words detail={detail} />
                {children}
                <View style={styles.rest} />
                <DoneBox
                  box={box}
                  done={detail.done}
                  onPress={() => {
                    // The page closes once it is done, and its row in the list takes the focus over.
                    keepFocusFor(detail.id);
                    mark(!detail.done);
                  }}
                />
              </HomeworkSheet>
            </Push>
          </View>
        </Drop>
      </LaidDown>
      <Press
        accessibilityRole="button"
        accessibilityLabel="Hausaufgabe löschen"
        disabled={falls}
        onPress={onDelete}
        style={[styles.delete, falls ? styles.gone : null]}
      >
        <Text variant="body" weight="heavy" style={styles.deleteWord}>
          Löschen
        </Text>
      </Press>
      {layer}
    </View>
  );
}

/** The sticker, and beside it the subject and the date. */
function Head({ detail }: { readonly detail: HomeworkItem.Detail }) {
  const { color, subject } = Theme.useTheme();
  const large = useLargeFont();
  // What was just ticked keeps its words.
  const changed = useChanged(detail.done);
  const finished = detail.done && !changed;

  const late = detail.late && !finished;
  const sticker = large ? 0 : art + Tokens.space.md - Tokens.space.xs;
  const due = finished ? detail.due : detail.dueDate;

  return (
    <View
      accessible
      role="img"
      aria-label={`${detail.subject}, ${finished || detail.late ? "" : "Abgabe: "}${due}`}
      style={large ? null : styles.head}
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
          beside={sticker}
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
              beside={sticker + (late ? dot + Tokens.space.sm : 0)}
              color={color.paperSoft}
            >
              {due}
            </SheetText>
          </View>
        </View>
      </View>
    </View>
  );
}

function Words({ detail }: { readonly detail: HomeworkItem.Detail }) {
  const { color, subject } = Theme.useTheme();

  return (
    <>
      <SheetTitle struck={detail.done} pen={subject[detail.mark.slot].text}>
        {detail.title}
      </SheetTitle>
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
  delete: {
    alignSelf: "center",
    justifyContent: "center",
    minHeight: Tokens.layout.minTarget,
    marginTop: Tokens.space.md,
    paddingHorizontal: Tokens.space.lg,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  gone: { opacity: 0 },
  deleteWord: { color: "#FFFFFF", textDecorationLine: "underline" },
});
