import { type CivilTime, type Course, DateText } from "@stu/core";
import { Paper } from "@stu/ui/Paper";
import { Press } from "@stu/ui/Press";
import { Heading } from "@stu/ui/Heading";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { useEffect, useRef } from "react";
import { StyleSheet, View } from "react-native";

import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import type { SubjectMark } from "../subject/SubjectMark.ts";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { AbsenceText } from "./AbsenceText.ts";
import { Stamp, type StampProps } from "./Stamp.tsx";

/** A Klausur the student missed, with the absence that notes it. */
export interface MissedExam {
  /** The absence's id. */
  readonly absence: string;
  readonly courseId: Course.Id;
  readonly date: CivilTime.PlainDate;
  /** What the school calls it, such as "Klausur" or "Lernkontrolle". */
  readonly name: string;
  readonly subject: string;
  /** The subject on a narrow line, such as "Mathe". */
  readonly brief: string;
  readonly mark: SubjectMark.Mark;
  /** The course's teacher, while the device still holds lessons that name them. */
  readonly teacher: string | undefined;
  readonly settled: boolean;
}

export interface MissedExamSheetProps {
  readonly exam: MissedExam;
  /** "Geklärt", and "Rückgängig" with `false` for as long as the stamped sheet still lies there. */
  readonly onSettle: (settled: boolean) => void;
  readonly onStamp: StampProps["onLand"];
}

/**
 * A missed Klausur as a sheet of squared paper: whom to ask, and "Geklärt" once it is sorted out. It
 * names no rule, because what replaces the Klausur is the teacher's decision (EB-VO-GO Nr. 7.15).
 */
export function MissedExamSheet({ exam, onSettle, onStamp }: MissedExamSheetProps) {
  const { color } = Theme.useTheme();
  const { mark, settled } = exam;
  const since = useSince(settled);
  const large = useLargeFont();

  return (
    <Paper pattern="squared">
      <View style={[styles.head, large ? styles.stacked : null]}>
        {mark.art === undefined ? (
          <SubjectMarker mark={mark} size={48} light />
        ) : (
          <SubjectSticker art={mark.art} size={56} />
        )}
        <View style={large ? styles.wide : styles.words}>
          <Heading
            variant="title3"
            weight="black"
            accessibilityRole="header"
            aria-level={2}
            style={{ color: color.paperInk }}
          >
            {AbsenceText.examMissed(exam.name)}
          </Heading>
          <Text variant="subhead" weight="bold" style={{ color: color.paperSoft }}>
            {`${exam.subject}, ${DateText.medium(exam.date)}`}
          </Text>
        </View>
      </View>
      <Text variant="callout" weight="bold" style={[styles.next, { color: color.paperInk }]}>
        {AbsenceText.ask(exam.teacher)}
      </Text>
      <View style={styles.foot}>
        <Press
          accessibilityRole="button"
          accessibilityLabel={`${settled ? "Rückgängig" : "Geklärt"}: ${exam.name} ${exam.subject}`}
          onPress={() => {
            // The second tap of a double tap would take back the first.
            if (since() > doubleTap) onSettle(!settled);
          }}
          style={[
            styles.settle,
            { borderColor: color.paperAccent },
            settled ? null : { backgroundColor: color.paperAccent },
          ]}
        >
          <Text
            variant="callout"
            weight="heavy"
            style={settled ? { color: color.paperAccent } : styles.white}
          >
            {settled ? "Rückgängig" : "Geklärt"}
          </Text>
        </Press>
        {/* There before the stamp, so Android and the browser read it out as it lands. */}
        <View accessibilityLiveRegion="polite">
          {settled ? (
            <Stamp
              text="geklärt"
              spoken={`${exam.name} ${exam.subject} geklärt`}
              onLand={onStamp}
            />
          ) : null}
        </View>
      </View>
    </Paper>
  );
}

const doubleTap = 400;

/** Milliseconds since `settled` last changed, asked for in a handler. */
export function useSince(settled: boolean) {
  const at = useRef(0);
  const was = useRef(settled);

  useEffect(() => {
    if (was.current === settled) return;

    was.current = settled;
    at.current = performance.now();
  }, [settled]);

  return () => performance.now() - at.current;
}

const styles = StyleSheet.create({
  head: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  // At large text the words need the whole width.
  stacked: { flexDirection: "column", alignItems: "flex-start" },
  words: { flex: 1 },
  wide: { alignSelf: "stretch" },
  next: { marginTop: Tokens.space.md },
  foot: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: Tokens.space.md,
    marginTop: Tokens.space.md,
  },
  settle: {
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.layout.margin,
    borderWidth: 2,
    borderRadius: Tokens.radius.pill,
    cursor: "pointer",
  },
  white: { color: "#FFFFFF" },
});
