import { type Absence, type CivilTime, DateText, type Signature } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { StyleSheet, View } from "react-native";

import { SignatureText } from "../signature/SignatureText.ts";
import { SignatureView } from "../signature/SignatureView.tsx";
import { AbsenceFacts, type AbsenceLine } from "./AbsenceFacts.tsx";

/** One signature an absence has. */
export interface Signed extends Absence.Signing {
  readonly drawn: Signature.Drawn;
}

export interface AbsenceSignaturesProps {
  readonly absence: AbsenceLine;
  /** The signatures it has, in the order they are drawn. */
  readonly signed: ReadonlyArray<Signed>;
  readonly today: CivilTime.PlainDate;
  /** "Entfernen", which asks first. */
  readonly onRemove: (signer: Signature.Signer) => void;
}

/** An absence with each signature under it, as on its line of the paper Studienbuch. */
export function AbsenceSignatures({ absence, signed, today, onRemove }: AbsenceSignaturesProps) {
  const { color } = Theme.useTheme();

  return (
    <Card padded>
      <View style={styles.facts}>
        <AbsenceFacts absence={absence} today={today} />
        {absence.excused ? (
          <Text variant="footnote" style={{ color: color.inkSoft }}>
            Ob das als Entschuldigung genügt, entscheidet deine Schule.
          </Text>
        ) : null}
      </View>
      {signed.map(({ signer, status, drawn }) => (
        <View key={signer} style={[styles.signature, { borderColor: color.hairline }]}>
          <View style={styles.head}>
            <View style={styles.text}>
              <Text variant="subhead" weight="bold" accessibilityRole="header" aria-level={2}>
                {SignatureText.of(signer)}
              </Text>
              <Text variant="footnote" style={{ color: color.inkSoft }}>
                {DateText.short(drawn.signedOn, today)}
              </Text>
            </View>
            <Link
              label="Entfernen"
              tone="danger"
              variant="subhead"
              aria-label={`${SignatureText.of(signer)} entfernen`}
              onPress={() => onRemove(signer)}
            />
          </View>
          {status === "Again" ? (
            <Text variant="footnote" style={{ color: color.danger }}>
              Die Unterschrift der Eltern wurde danach geändert oder entfernt. Darum zählt diese
              nicht mehr.
            </Text>
          ) : null}
          <SignatureView strokes={drawn.strokes} />
        </View>
      ))}
    </Card>
  );
}

const styles = StyleSheet.create({
  facts: { gap: Tokens.space.xs },
  signature: { borderTopWidth: 1, paddingTop: Tokens.space.md, gap: Tokens.space.xs },
  head: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  text: { flex: 1 },
});
