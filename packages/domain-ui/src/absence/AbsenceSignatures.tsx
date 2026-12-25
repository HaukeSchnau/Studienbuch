import { type Absence, type CivilTime, DateText } from "@stu/core";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { SignatureView } from "../signature/SignatureView.tsx";
import { AbsenceFacts, type AbsenceLine, type SignerLine } from "./AbsenceFacts.tsx";
import { AbsenceText } from "./AbsenceText.ts";

export interface AbsenceSignaturesProps {
  readonly absence: AbsenceLine;
  readonly today: CivilTime.PlainDate;
  /** "Unterschreiben lassen", for each signer who is up next. */
  readonly onSign: (signer: Absence.Signer) => void;
  /** "Entfernen", which asks first. */
  readonly onRemove: (signer: SignerLine) => void;
}

/** An absence with a line for everyone who signs it, as in the paper Studienbuch. */
export function AbsenceSignatures({ absence, today, onSign, onRemove }: AbsenceSignaturesProps) {
  const { color } = Theme.useTheme();

  const byClassTeacher = absence.signers.some(
    ({ whose, status }) => whose === "classTeacher" && status !== "Void",
  );

  return (
    <View style={styles.page}>
      <View style={styles.facts}>
        <AbsenceFacts absence={absence} today={today} />
        {absence.excused ? (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            {AbsenceText.schoolDecides}
          </Text>
        ) : null}
      </View>
      {absence.signers.map((line) => {
        const { signer, whose, drawn, due, status } = line;
        const name = SignatureText.short(whose);

        const sign = due ? (
          <Link
            label="Unterschreiben lassen"
            variant="subhead"
            aria-label={`Unterschreiben lassen: ${name}`}
            onPress={() => onSign(signer)}
          />
        ) : null;

        const under =
          drawn !== undefined
            ? DateText.short(drawn.signedOn, today)
            : whose === "parent"
              ? `Zuerst die Eltern, dann die ${byClassTeacher ? "Klassenlehrkraft" : "Lehrkräfte"}`
              : undefined;

        return (
          <View
            // Two courses can have one name, as two the device no longer holds.
            key={signer._tag === "Teacher" ? signer.courseId : signer._tag}
            style={[styles.signature, { borderColor: color.rule }]}
          >
            <View style={styles.head}>
              <View style={styles.text}>
                <Text variant="subhead" weight="bold" accessibilityRole="header" aria-level={2}>
                  {name}
                </Text>
                {under === undefined ? null : (
                  <Text variant="footnote" style={{ color: color.inkSoft }}>
                    {under}
                  </Text>
                )}
              </View>
              {drawn === undefined ? (
                sign
              ) : (
                <Link
                  label="Entfernen"
                  tone="danger"
                  variant="subhead"
                  aria-label={`${SignatureText.of(whose)} entfernen`}
                  onPress={() => onRemove(line)}
                />
              )}
            </View>
            {drawn === undefined ? null : (
              <View style={styles.drawn}>
                <SignatureView strokes={drawn.strokes} />
              </View>
            )}
            {status === "Again" || status === "Void" ? (
              <>
                <Text variant="footnote" style={{ color: color.danger }}>
                  {status === "Again"
                    ? "Diese Unterschrift zählt nicht mehr. Die Lehrkraft unterschreibt noch einmal, nach den Eltern."
                    : "Diese Unterschrift zählt nicht mehr."}
                </Text>
                <View style={styles.again}>{sign}</View>
              </>
            ) : null}
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  page: { gap: Tokens.space.lg },
  facts: { gap: Tokens.space.xs },
  signature: { borderTopWidth: 1, paddingTop: Tokens.space.md, gap: Tokens.space.xs },
  head: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  text: { flex: 1 },
  // About as large as on paper, so an absence's many signatures stay on one screen.
  drawn: { width: 200 },
  again: { flexDirection: "row" },
});
