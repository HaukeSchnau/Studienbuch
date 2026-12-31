import type { Absence, CivilTime } from "@stu/core";
import { HeadingPress } from "@stu/ui/HeadingPress";
import { Icon } from "@stu/ui/Icon";
import { Press } from "@stu/ui/Press";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Frame } from "@stu/ui/Frame";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLayout } from "@stu/ui/useLayout";
import { StyleSheet, View } from "react-native";

import { type Board, NothingOpen } from "./AbsenceBoard.tsx";
import { AbsenceText } from "./AbsenceText.ts";
import type { MissedExam } from "./MissedExamSheet.tsx";
import { Paperwork } from "./Paperwork.tsx";
import { all, first, useStamped } from "./useStamped.ts";

export interface AbsenceGlanceProps {
  /** `undefined` while the notebook is locked. */
  readonly board: Board | undefined;
  readonly today: CivilTime.PlainDate;
  /** No other page covers the Übersicht, so a stamp may land (`useStamped`). */
  readonly visible: boolean;
  /** A screen reader is on, so a stamped paper keeps its place (`Paperwork`). */
  readonly reader: boolean;
  /** How many stamps landed on any screen (`useStamped`). */
  readonly landed: number;
  /** A stamp lands: its haptic. */
  readonly onStamp: () => void;
  /** "+": a new absence. */
  readonly onAdd?: (() => void) | undefined;
  /** The title: all absences. */
  readonly onAll: () => void;
  /** An absence's own page. */
  readonly onOpen: (id: string) => void;
  readonly onSign: (id: string, signer: Absence.Signer) => void;
  /** "Geklärt", or "Rückgängig" with `false`. */
  readonly onSettle: (exam: MissedExam, settled: boolean) => void;
  /** It has a column of its own, with room for every open paper, not only the first. */
  readonly column?: boolean;
}

/**
 * Fehlzeiten on the Übersicht: what has to be done next lies there as the paper it is on the
 * Fehlzeiten page, a missed Klausur before a slip to sign, and the title counts the rest. A `column` has
 * them all. With nothing open it is one line.
 */
export function AbsenceGlance({
  board,
  today,
  visible,
  reader,
  landed,
  onStamp,
  onAdd,
  onAll,
  onOpen,
  onSign,
  onSettle,
  column = false,
}: AbsenceGlanceProps) {
  const { color } = Theme.useTheme();
  const { width } = Frame.useFrame();
  const { layout, onLayout } = useLayout();
  const { shown, release } = useStamped(board ?? nothing, visible, landed, column ? all : first);
  const { exams, unsigned, done } = shown;
  // A paper that is done still lies there for a moment, and counts no more.
  const open = board === undefined ? 0 : AbsenceText.openCount(board);

  return (
    <View>
      <View onLayout={onLayout} style={styles.head}>
        <HeadingPress
          label={open === 0 ? "Fehlzeiten" : `Fehlzeiten, ${String(open)} offen`}
          hint="Öffnet alle Fehlzeiten"
          onPress={onAll}
          style={styles.title}
        >
          <Heading
            variant="title1"
            weight="black"
            room={(layout?.width ?? width - 2 * Tokens.layout.margin) - Tokens.layout.minTarget}
            style={styles.name}
          >
            Fehlzeiten
          </Heading>
          <Icon name="chevron" color={color.ink} size={24} />
          {open === 0 ? null : (
            <Text variant="callout" weight="heavy">
              {open} offen
            </Text>
          )}
        </HeadingPress>
        {onAdd === undefined ? null : (
          <Press
            accessibilityRole="button"
            accessibilityLabel="Fehlzeit eintragen"
            onPress={onAdd}
            style={styles.add}
          >
            <Icon name="plus" color={color.accent} size={28} />
          </Press>
        )}
      </View>
      {board === undefined ? (
        <Text variant="callout" style={{ color: color.inkSoft }}>
          Deine Fehlzeiten sind verschlüsselt. Entsperr dein Notizbuch, dann stehen sie hier.
        </Text>
      ) : (
        <>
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
            brief={column}
          />
        </>
      )}
    </View>
  );
}

const nothing: Board = { exams: [], unsigned: [], done: [] };

const styles = StyleSheet.create({
  head: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    // The plus's drawn edge stands on the margin, its target reaches past it.
    marginRight: -Tokens.space.md,
    marginBottom: Tokens.space.sm,
  },
  title: {
    flexShrink: 1,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    alignContent: "center",
    columnGap: Tokens.space.xs,
    minHeight: Tokens.layout.minTarget,
    borderRadius: Tokens.radius.cell,
  },
  name: { fontSize: 26, letterSpacing: -0.2 },
  add: {
    width: Tokens.layout.minTarget,
    height: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
});
