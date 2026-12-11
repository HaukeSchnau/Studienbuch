import { Abitur } from "@stu/core";
import { Card } from "@stu/ui/Card";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import { StyleSheet, View } from "react-native";

import { GradeText } from "./GradeText.ts";

export interface AbiturCardProps {
  readonly projection: Abitur.Projection;
  /** A subject's name by its id, for the Prüfungsfächer still without a Stand. */
  readonly subject: (id: string) => string;
}

/** "Chemie (P4) und ein Kurs außer deinen Prüfungsfächern" */
const listed = (items: ReadonlyArray<string>) =>
  items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} und ${items.at(-1) ?? ""}`;

const shortfalls: Record<Abitur.Shortfall, string> = {
  ZeroPoints: "Ein Ergebnis hat 0 Punkte.",
  BelowFive: "Mehr als 6 Ergebnisse liegen unter 5 Punkten.",
  FirstThreeBelowFive: "Weniger als 9 Ergebnisse in P1 bis P3 haben 5 Punkte oder mehr.",
  BlockI: "Block I hat weniger als 200 Punkte.",
  ExamsBelowFive: "Weniger als drei Prüfungen haben 5 Punkte oder mehr.",
  BlockII: "Block II hat weniger als 100 Punkte.",
};

/** "2,3" from a Durchschnittsnote in tenths. */
const grade = (tenths: number) => `${String(Math.floor(tenths / 10))},${String(tenths % 10)}`;

/**
 * Where the student's grades lead in the Abitur (`Abitur.project`): the Durchschnittsnote with its
 * two blocks, the rules a weak result breaks, and what the projection leaves out. Before that, what
 * it still needs.
 */
export function AbiturCard({ projection, subject }: AbiturCardProps) {
  const { color } = Theme.useTheme();

  return (
    <Card style={styles.card}>
      {Abitur.Projection.$match(projection, {
        Unmarked: ({ missing }) => (
          <>
            <Text variant="headline" weight="bold" accessibilityRole="header" aria-level={2}>
              Abitur
            </Text>
            <Text variant="callout" style={{ color: color.inkSoft }}>
              {`Markiere deine fünf Prüfungsfächer, dann rechnet Studienbuch hoch, zu welchem Abitur deine Noten führen. Das geht auf der Seite jedes Kurses. Noch offen: ${listed(missing.map(GradeText.examSubject))}.`}
            </Text>
          </>
        ),
        Waiting: ({ subjects, others }) => {
          const items = [
            ...subjects.map(
              (each) => `${subject(each.subject)} (${GradeText.examSubject(each.examSubject)})`,
            ),
            ...(others ? ["ein Kurs außer deinen Prüfungsfächern"] : []),
          ];

          return (
            <>
              <Text variant="headline" weight="bold" accessibilityRole="header" aria-level={2}>
                Abitur
              </Text>
              <Text variant="callout" style={{ color: color.inkSoft }}>
                {`Sobald ${listed(items)} einen Stand ${items.length === 1 ? "hat" : "haben"}, rechnet Studienbuch hoch, zu welchem Abitur deine Noten führen.`}
              </Text>
            </>
          );
        },
        Projected: (each) => <Projected {...each} />,
      })}
    </Card>
  );
}

function Projected({
  blockI,
  blockII,
  total,
  grade: tenths,
  shortfalls: broken,
  halbjahre,
}: Extract<Abitur.Projection, { readonly _tag: "Projected" }>) {
  const { color } = Theme.useTheme();
  const shown = Option.map(tenths, grade);

  return (
    <>
      <View style={styles.top}>
        <View style={styles.shrink}>
          <Text
            variant="subhead"
            style={{ color: color.inkSoft }}
            accessibilityRole="header"
            aria-level={2}
          >
            Abitur, hochgerechnet
          </Text>
          <Text
            variant="title1"
            weight="bold"
            accessibilityLabel={Option.match(shown, {
              onNone: () => "Abitur so nicht bestanden",
              onSome: (text) => `Abiturschnitt ungefähr ${text}`,
            })}
            style={[styles.big, { color: Option.isSome(shown) ? color.accent : color.warning }]}
          >
            {Option.match(shown, { onNone: () => "–", onSome: (text) => `≈ ${text}` })}
          </Text>
        </View>
        <Text variant="footnote" style={[styles.of, { color: color.inkSoft }]}>
          {`≈ ${String(total)} von 900 Punkten`}
        </Text>
      </View>
      <View style={[styles.blocks, { borderColor: color.hairline }]}>
        <Block
          name="Block I"
          text={`${blockI.estimated ? "≈ " : ""}${String(blockI.points)} von 600`}
          detail={`aus ${String(halbjahre)} von 4 Halbjahren`}
        />
        <Block
          name="Block II"
          text={`≈ ${String(blockII)} von 300`}
          detail="Prüfungen geschätzt aus dem Stand"
        />
      </View>
      {broken.length > 0 ? (
        <View style={styles.broken}>
          <Text variant="callout" weight="semibold" style={{ color: color.warning }}>
            So wäre das Abitur nicht bestanden:
          </Text>
          {broken.map((each) => (
            <Text key={each} variant="callout" style={{ color: color.warning }}>
              {shortfalls[each]}
            </Text>
          ))}
        </View>
      ) : null}
      <Text variant="footnote" style={{ color: color.inkSoft }}>
        Gezählt sind alle Halbjahre deiner Prüfungsfächer, P1 und P2 doppelt, und deine 12 besten
        anderen Ergebnisse. Ein Halbjahr, das noch fehlt, zählt mit deinem bisherigen Schnitt im
        Fach. Welche anderen Kurse du einbringen musst oder darfst, etwa Seminarfach oder Sport,
        prüft Studienbuch nicht.
      </Text>
    </>
  );
}

function Block({
  name,
  text,
  detail,
}: {
  readonly name: string;
  readonly text: string;
  readonly detail: string;
}) {
  const { color } = Theme.useTheme();

  return (
    <View style={styles.block}>
      <View style={styles.shrink}>
        <Text variant="callout" weight="semibold">
          {name}
        </Text>
        <Text variant="footnote" style={{ color: color.inkSoft }}>
          {detail}
        </Text>
      </View>
      <Text variant="callout" weight="semibold" style={styles.points}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { padding: Tokens.layout.cardPadding, gap: Tokens.space.md },
  top: { flexDirection: "row", alignItems: "flex-start", gap: Tokens.space.md },
  shrink: { flex: 1, gap: Tokens.space.xxs },
  big: { fontVariant: ["tabular-nums"] },
  of: { textAlign: "right", maxWidth: 150 },
  blocks: { borderTopWidth: 1, paddingTop: Tokens.space.sm, gap: Tokens.space.sm },
  block: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  points: { fontVariant: ["tabular-nums"] },
  broken: { gap: Tokens.space.xxs },
});
