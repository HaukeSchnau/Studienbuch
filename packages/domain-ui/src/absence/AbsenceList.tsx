import type { CivilTime } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Link } from "@stu/ui/Link";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Pressable, StyleSheet, View } from "react-native";

import { AbsenceFacts, type AbsenceLine } from "./AbsenceFacts.tsx";
import { AbsenceText } from "./AbsenceText.ts";

export interface AbsenceListProps {
  /** Newest first. */
  readonly absences: ReadonlyArray<AbsenceLine>;
  readonly today: CivilTime.PlainDate;
  /** "Entschuldigen", or "Unterschriften ansehen" once everyone has signed. */
  readonly onSignatures: (id: string) => void;
  /** "Löschen", which asks first. Absent while the notebook can't be written. */
  readonly onDelete?: ((id: string) => void) | undefined;
}

/** A term's absences, each with the way to its signatures and its way to delete it. */
export function AbsenceList({ absences, today, onSignatures, onDelete }: AbsenceListProps) {
  const { color } = Theme.useTheme();

  return (
    <Card>
      {absences.length === 0 ? (
        <Text variant="callout" style={[styles.none, { color: color.inkSoft }]}>
          Noch keine Fehlzeiten in diesem Halbjahr.
        </Text>
      ) : (
        absences.map((absence, index) => {
          const days = AbsenceText.days(absence.days, today);
          const signatures = absence.excused ? "Unterschriften ansehen" : "Entschuldigen";

          return (
            <View
              key={absence.id}
              style={[
                styles.row,
                index > 0 ? { borderTopWidth: StyleSheet.hairlineWidth } : null,
                { borderColor: color.hairline },
              ]}
            >
              <View style={styles.text}>
                <AbsenceFacts absence={absence} today={today} />
                <View style={styles.signatures}>
                  <Link
                    label={signatures}
                    variant="subhead"
                    aria-label={`${signatures}: Fehlzeit ${days}`}
                    onPress={() => onSignatures(absence.id)}
                  />
                </View>
              </View>
              {onDelete === undefined ? null : (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Fehlzeit ${days} löschen`}
                  onPress={() => onDelete(absence.id)}
                  style={({ pressed }) => [styles.delete, pressed ? styles.pressed : null]}
                >
                  <Icon name="delete" color={color.danger} size={22} />
                </Pressable>
              )}
            </View>
          );
        })
      )}
    </Card>
  );
}

const styles = StyleSheet.create({
  none: { padding: Tokens.layout.cardPadding },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: Tokens.space.md,
    paddingTop: Tokens.space.md,
    paddingLeft: Tokens.layout.cardPadding,
    paddingRight: Tokens.space.sm,
  },
  text: { flex: 1 },
  signatures: { flexDirection: "row" },
  delete: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
});
