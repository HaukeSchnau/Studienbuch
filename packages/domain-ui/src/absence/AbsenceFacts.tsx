import type { Absence, CivilTime } from "@stu/core";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { StatusSticker } from "../status/StatusSticker.tsx";
import { AbsenceText } from "./AbsenceText.ts";

/** One absence as the list and its signatures' page show it. */
export interface AbsenceLine {
  readonly id: string;
  readonly days: CivilTime.DateRange;
  readonly reason: string;
  /** Over all its courses. */
  readonly lessons: number;
  /** The names of the courses it missed, such as "Mathematik". */
  readonly courses: ReadonlyArray<string>;
  /** Who has signed it and who still has to (`Absence.signers`). */
  readonly signers: ReadonlyArray<Absence.Signing>;
  /** Everyone who has to sign has. */
  readonly excused: boolean;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

/**
 * What an absence says: its days, its lessons, its reason and its courses, as legacy's Fehlzeiten
 * cards showed them, and "Entschuldigt" or whose signature is there and whose is missing.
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
        <Text variant="headline" weight="regular" style={{ color: color.inkSoft }}>
          , {absence.reason}
        </Text>
      </Text>
      <Text variant="subhead" style={{ color: color.inkSoft }}>
        {absence.courses.join(", ")}
      </Text>
      <View style={styles.signers}>
        {absence.excused ? (
          <Signer done text="Entschuldigt" />
        ) : (
          absence.signers.map(({ signer, status }) => (
            <Signer
              key={signer}
              done={status === "Signed"}
              text={
                status === "Again"
                  ? `${SignatureText.short(signer)} muss neu unterschreiben`
                  : SignatureText.short(signer)
              }
              spoken={
                status === "Again"
                  ? undefined
                  : `${SignatureText.of(signer)}${status === "Signed" ? "" : " fehlt"}`
              }
            />
          ))
        )}
      </View>
    </View>
  );
}

/** A tick or a cross with its words. `spoken` says to a screen reader what the sticker shows. */
function Signer({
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
