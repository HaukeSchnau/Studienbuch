import type { Absence, CivilTime } from "@stu/core";
import { Link } from "@stu/ui/Link";
import { Press } from "@stu/ui/Press";
import { StackingRow } from "@stu/ui/StackingRow";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { StatusSticker } from "../status/StatusSticker.tsx";
import type { Slip } from "./AbsenceSlip.tsx";
import { AbsenceText } from "./AbsenceText.ts";
import type { MissedExam } from "./MissedExamSheet.tsx";
import { Paperwork, type PaperworkProps } from "./Paperwork.tsx";
import { examKey, useStamped } from "./useStamped.ts";

/** Something that is done: an absence everyone has signed, or a Klausur that is sorted out. */
export type Done =
  | { readonly kind: "absence"; readonly slip: Slip }
  | { readonly kind: "exam"; readonly exam: MissedExam };

/** What a student still has to do about their absences, and what is done. */
export interface Board {
  /** Not sorted out yet, oldest first. */
  readonly exams: ReadonlyArray<MissedExam>;
  /** Someone still has to sign these, oldest first. */
  readonly unsigned: ReadonlyArray<Slip>;
  /** Newest first. */
  readonly done: ReadonlyArray<Done>;
}

export interface AbsenceBoardProps extends Pick<
  PaperworkProps,
  "marked" | "asked" | "onMarked" | "inLine"
> {
  readonly board: Board;
  readonly today: CivilTime.PlainDate;
  /** No other page covers the board, so a stamp may land (`useStamped`). */
  readonly visible: boolean;
  /** A screen reader is on, so a stamped paper keeps its place (`Paperwork`). */
  readonly reader: boolean;
  /** How many stamps landed on any screen (`useStamped`). */
  readonly landed: number;
  /** A stamp lands: its haptic. */
  readonly onStamp: () => void;
  /** An absence's own page, or its day in the calendar beside. */
  readonly onOpen: (id: string) => void;
  readonly onSign: (id: string, signer: Absence.Signer) => void;
  /** "Geklärt", or "Doch noch offen" with `false`. */
  readonly onSettle: (exam: MissedExam, settled: boolean) => void;
}

/** "Offen": the missed Klausuren first, then the slips to sign, and what is done as a quiet list. */
export function AbsenceBoard({
  board,
  today,
  visible,
  reader,
  landed,
  onStamp,
  onOpen,
  onSign,
  onSettle,
  marked,
  asked,
  onMarked,
  inLine,
}: AbsenceBoardProps) {
  const { shown, release } = useStamped(board, visible, landed);
  const { exams, unsigned, done } = shown;

  return (
    <View>
      {exams.length + unsigned.length === 0 ? <NothingOpen any={done.length > 0} /> : null}
      <Paperwork
        exams={exams}
        slips={unsigned}
        today={today}
        reader={reader}
        onOpen={onOpen}
        onSign={onSign}
        onSettle={onSettle}
        onStamp={onStamp}
        onClosed={release}
        marked={marked}
        asked={asked}
        onMarked={onMarked}
        inLine={inLine}
      />
      {done.length === 0 ? null : <DoneList done={done} onOpen={onOpen} onSettle={onSettle} />}
    </View>
  );
}

/** "Erledigt": what is done, as quiet rows, newest first. */
export function DoneList({
  done,
  onOpen,
  onSettle,
}: Pick<AbsenceBoardProps, "onOpen" | "onSettle"> & Pick<Board, "done">) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.done}>
      <Heading variant="title3" weight="black" accessibilityRole="header" aria-level={2}>
        Erledigt
      </Heading>
      <View>
        {done.map((each, index) =>
          each.kind === "absence" ? (
            <DoneRow
              key={each.slip.id}
              divided={index > 0}
              title={AbsenceText.long(each.slip.days)}
              detail={AbsenceText.lessons(each.slip.lessons)}
              waiting={each.slip.waiting}
              onPress={() => onOpen(each.slip.id)}
            />
          ) : (
            <DoneRow
              key={examKey(each.exam)}
              divided={index > 0}
              title={`${each.exam.name} ${each.exam.subject}`}
              detail="geklärt"
              back={() => onSettle(each.exam, false)}
            />
          ),
        )}
      </View>
      <Text variant="footnote" style={{ color: color.inkSoft }}>
        {AbsenceText.schoolDecides}
      </Text>
    </View>
  );
}

/** One line where the slips would lie. */
export function NothingOpen({ any }: { readonly any: boolean }) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.nothing}>
      {any ? <StatusSticker status="confirmed" size={32} /> : null}
      <Text
        variant="callout"
        weight="bold"
        style={[styles.shrink, { color: any ? color.ink : color.inkSoft }]}
      >
        {any ? "Alles entschuldigt" : "Noch keine Fehlzeiten in diesem Halbjahr."}
      </Text>
    </View>
  );
}

function DoneRow({
  title,
  detail,
  divided,
  waiting = false,
  onPress,
  back,
}: {
  readonly title: string;
  readonly detail: string;
  readonly divided: boolean;
  /** This device hasn't sent it yet. */
  readonly waiting?: boolean;
  readonly onPress?: () => void;
  /** Takes it back to what is open. */
  readonly back?: () => void;
}) {
  const { color } = Theme.useTheme();

  const content = (
    <StackingRow
      lead={<StatusSticker status="confirmed" size={Tokens.space.xxl} />}
      trail={
        <Text variant="subhead" weight="bold" style={{ color: color.inkSoft }}>
          {detail}
        </Text>
      }
    >
      <Text variant="headline" weight="heavy">
        {title}
      </Text>
      {waiting ? (
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          wartet auf Verbindung
        </Text>
      ) : null}
    </StackingRow>
  );

  return (
    <View style={divided ? { borderTopWidth: 1, borderColor: color.rule } : null}>
      {onPress === undefined ? (
        <View style={styles.row}>{content}</View>
      ) : (
        <Press
          accessibilityRole="button"
          accessibilityLabel={`Fehlzeit ${title}, ${detail}, entschuldigt`}
          onPress={onPress}
          style={styles.row}
        >
          {content}
        </Press>
      )}
      {back === undefined ? null : (
        <View style={styles.back}>
          <Link
            variant="subhead"
            label="Doch noch offen"
            aria-label={`Doch noch offen: ${title}`}
            onPress={back}
          />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  nothing: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    minHeight: Tokens.layout.minTarget,
  },
  shrink: { flexShrink: 1 },
  done: { gap: Tokens.space.sm, marginTop: Tokens.space.lg },
  row: {
    justifyContent: "center",
    minHeight: 58,
    paddingVertical: Tokens.space.sm,
  },
  back: {
    flexDirection: "row",
    marginLeft: Tokens.space.xxl + Tokens.space.md,
    marginTop: -Tokens.space.md,
    paddingBottom: Tokens.space.xs,
  },
});
