import type { CivilTime } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Icon } from "@stu/ui/Icon";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { Pressable, StyleSheet, View } from "react-native";

import { AbsenceText } from "./AbsenceText.ts";

/** One absence as the list shows it. */
export interface AbsenceLine {
  readonly id: string;
  readonly days: CivilTime.DateRange;
  readonly reason: string;
  /** Over all its courses. */
  readonly lessons: number;
  /** The names of the courses it missed, such as "Mathematik". */
  readonly courses: ReadonlyArray<string>;
  /** This device hasn't sent it yet. */
  readonly waiting: boolean;
}

export interface AbsenceListProps {
  /** Newest first. */
  readonly absences: ReadonlyArray<AbsenceLine>;
  readonly today: CivilTime.PlainDate;
  /** "Löschen", which asks first. Absent while the notebook can't be written. */
  readonly onDelete?: ((id: string) => void) | undefined;
}

/**
 * A term's absences, each with its days, its lessons, its reason and its courses, as legacy's
 * Fehlzeiten cards showed them, and its way to delete it.
 */
export function AbsenceList({ absences, today, onDelete }: AbsenceListProps) {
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
                <View style={styles.when}>
                  <Text variant="footnote" weight="medium" style={{ color: color.inkSoft }}>
                    {days}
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
    paddingVertical: Tokens.space.md,
    paddingLeft: Tokens.layout.cardPadding,
    paddingRight: Tokens.space.sm,
  },
  text: { flex: 1, gap: Tokens.space.xxs },
  when: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  delete: {
    minWidth: Tokens.layout.minTarget,
    minHeight: Tokens.layout.minTarget,
    alignItems: "center",
    justifyContent: "center",
    cursor: "pointer",
  },
  pressed: { opacity: 0.7 },
});
