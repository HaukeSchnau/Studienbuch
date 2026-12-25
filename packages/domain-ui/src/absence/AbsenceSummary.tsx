import { Button } from "@stu/ui/Button";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Pressable, StyleSheet, View } from "react-native";

import { StatusSticker } from "../status/StatusSticker.tsx";
import { AbsenceText } from "./AbsenceText.ts";

/** The term's absences, counted. */
export interface Counted {
  readonly absences: number;
  /** Each school day once (`Absence.days`). */
  readonly days: number;
  readonly lessons: number;
  /** Absences that still need a signature (`Absence.excused`). */
  readonly open: number;
}

export interface AbsenceSummaryProps {
  /** The term's, `undefined` while the notebook is locked. */
  readonly counted: Counted | undefined;
  /** Some term has absences, so "Alle ansehen" leads somewhere. */
  readonly any: boolean;
  /** "+": a new absence. */
  readonly onAdd?: (() => void) | undefined;
  /** "Alle ansehen": the term's absences. */
  readonly onAll: () => void;
}

/**
 * The Übersicht's Fehlzeiten card, as legacy's: how often the student missed school
 * this term, whether signatures are missing, "+" to note a day, and "Alle ansehen" for the list.
 */
export function AbsenceSummary({ counted, any, onAdd, onAll }: AbsenceSummaryProps) {
  const { color } = Theme.useTheme();

  return (
    <Card>
      <View style={styles.summary}>
        <View style={styles.header}>
          <Text
            variant="title2"
            accessibilityRole="header"
            aria-level={2}
            style={{ color: color.accent }}
          >
            Fehlzeiten
          </Text>
          {onAdd === undefined ? null : (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Fehlzeit eintragen"
              onPress={onAdd}
              style={({ pressed }) => [styles.add, pressed ? styles.pressed : null]}
            >
              <Icon name="plus" color={color.accent} size={28} />
            </Pressable>
          )}
        </View>
        {counted === undefined ? (
          <Text variant="callout" style={{ color: color.inkSoft }}>
            Deine Fehlzeiten sind verschlüsselt. Entsperr dein Notizbuch, dann stehen sie hier.
          </Text>
        ) : counted.absences === 0 && any ? (
          <Text variant="callout" style={{ color: color.ink }}>
            In diesem Halbjahr hast du noch keine Fehlzeiten eingetragen.
          </Text>
        ) : counted.absences === 0 ? (
          <Text variant="callout" style={{ color: color.ink }}>
            Du hast noch keine Fehlzeiten eingetragen. Wirst du heute oder morgen fehlen? Trag es
            dir direkt hier ein!
          </Text>
        ) : (
          <>
            <Text variant="callout" style={{ color: color.ink }}>
              In diesem Halbjahr hast du{" "}
              <Text variant="callout" weight="bold">
                {AbsenceText.onDays(counted.days)}
              </Text>{" "}
              gefehlt, zusammen{" "}
              <Text variant="callout" weight="bold">
                {AbsenceText.lessons(counted.lessons)}
              </Text>
              .
            </Text>
            <View style={styles.open}>
              <StatusSticker status={counted.open === 0 ? "confirmed" : "attention"} size={24} />
              <Text variant="callout" style={[styles.shrink, { color: color.ink }]}>
                {AbsenceText.open(counted.open)}
              </Text>
            </View>
          </>
        )}
        {counted === undefined || !any ? null : (
          <View style={styles.all}>
            <Button small kind="action" label="Alle ansehen" onPress={onAll} />
          </View>
        )}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  summary: {
    paddingVertical: Tokens.space.lg,
    paddingLeft: Tokens.layout.cardPadding,
    paddingRight: Tokens.space.lg,
    gap: Tokens.space.md,
  },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  add: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
  open: { flexDirection: "row", alignItems: "center", gap: Tokens.space.sm },
  shrink: { flexShrink: 1 },
  all: { alignItems: "flex-end" },
});
