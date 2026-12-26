import type { Absence, CivilTime } from "@stu/core";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { StatusSticker } from "../status/StatusSticker.tsx";
import { AbsenceText } from "./AbsenceText.ts";

/** One signer of an absence, with the name of a teacher's course. */
export interface SignerLine extends Absence.Signing {
  readonly whose: SignatureText.Whose;
  /** They are up next (`Absence.due`). */
  readonly due: boolean;
}

/** One absence as the list and its signatures' page show it. */
export interface AbsenceLine {
  readonly id: string;
  readonly days: CivilTime.DateRange;
  /** `undefined` where the student gave none. */
  readonly reason: string | undefined;
  /** Over all its courses. */
  readonly lessons: number;
  /** The names of the courses it missed, such as "Mathematik". */
  readonly courses: ReadonlyArray<string>;
  /** Who has signed it and who still has to: the parent, the class teacher, the teachers by course. */
  readonly signers: ReadonlyArray<SignerLine>;
  /** Everyone who has to sign has. */
  readonly excused: boolean;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

/**
 * What an absence says: its days, its lessons, its reason and its courses, as legacy's Fehlzeiten
 * cards showed them, and "Entschuldigt" or how far its signatures are.
 */
export function AbsenceFacts({
  absence,
  today,
}: {
  readonly absence: AbsenceLine;
  readonly today: CivilTime.PlainDate;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.facts}>
      <View style={styles.when}>
        <Text variant="footnote" weight="medium" style={{ color: color.inkSoft }}>
          {AbsenceText.days(absence.days, today)}
        </Text>
        {absence.waiting ? (
          <Text variant="footnote" weight="semibold" style={{ color: color.inkSoft }}>
            · wartet auf Verbindung
          </Text>
        ) : null}
      </View>
      <Text variant="headline">
        {AbsenceText.lessons(absence.lessons)}
        {absence.reason === undefined ? null : (
          <Text variant="headline" weight="regular" style={{ color: color.inkSoft }}>
            , {absence.reason}
          </Text>
        )}
      </Text>
      <Text variant="subhead" style={{ color: color.inkSoft }}>
        {absence.courses.join(", ")}
      </Text>
      <View style={styles.signers}>
        {absence.excused ? <Mark done text="Entschuldigt" /> : <Marks signers={absence.signers} />}
      </View>
    </View>
  );
}

/**
 * A mark for the parents and one for the class teacher, or for the teachers together, as an absence
 * can miss ten courses.
 */
function Marks({ signers }: { readonly signers: ReadonlyArray<SignerLine> }) {
  const parent = signers.find(({ whose }) => whose === "parent");
  const needed = signers.filter(({ whose, status }) => whose !== "parent" && status !== "Void");
  const missing = needed.filter(({ status }) => status !== "Signed");

  return (
    <>
      {parent === undefined ? null : (
        <Mark
          done={parent.status === "Signed"}
          text={SignatureText.short("parent")}
          spoken={`${SignatureText.of("parent")}${parent.status === "Signed" ? "" : " fehlt"}`}
        />
      )}
      <Mark
        done={missing.length === 0}
        text={
          needed.some(({ whose }) => whose === "classTeacher")
            ? SignatureText.short("classTeacher")
            : AbsenceText.teachers(needed.length - missing.length, needed.length)
        }
        spoken={
          missing.length === 0
            ? undefined
            : `Es fehlt noch: ${missing.map(({ whose }) => SignatureText.short(whose)).join(", ")}`
        }
      />
    </>
  );
}

/** A tick or a cross with its words. `spoken` says to a screen reader what the sticker shows. */
function Mark({
  done,
  text,
  spoken,
}: {
  readonly done: boolean;
  readonly text: string;
  readonly spoken?: string | undefined;
}) {
  const { color } = Theme.useTheme();

  return (
    <View accessible role="img" aria-label={spoken ?? text} style={styles.signer}>
      <StatusSticker status={done ? "confirmed" : "missing"} size={20} />
      <Text
        variant="footnote"
        weight="semibold"
        style={[styles.shrink, { color: done ? color.accent : color.danger }]}
      >
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  facts: { gap: Tokens.space.xxs },
  when: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  signers: {
    flexDirection: "row",
    flexWrap: "wrap",
    columnGap: Tokens.space.lg,
    rowGap: Tokens.space.xs,
    marginTop: Tokens.space.xs,
  },
  signer: { flexDirection: "row", alignItems: "center", gap: Tokens.space.xs },
  shrink: { flexShrink: 1 },
});
