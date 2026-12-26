import { Button } from "@stu/ui/Button";
import { Link } from "@stu/ui/Link";
import { Paper, ruledLine } from "@stu/ui/Paper";
import { Press } from "@stu/ui/Press";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useLargeFont } from "@stu/ui/useLargeText";
import { useLayout } from "@stu/ui/useLayout";
import * as Arr from "effect/Array";
import { StyleSheet, View } from "react-native";

import type { SubjectMark } from "../subject/SubjectMark.ts";
import { SubjectMarker } from "../subject/SubjectMarker.tsx";
import { SubjectSticker } from "../subject/SubjectSticker.tsx";
import { StickerRows } from "./StickerRows.ts";
import { TermText } from "./TermText.ts";

/** A subject of the last Halbjahr. */
export interface Subject {
  readonly name: string;
  readonly mark: SubjectMark.Mark;
  readonly missing: boolean;
}

/** A new course to choose between, as the course step names it. */
export interface Group {
  readonly id: string;
  readonly course: string;
  readonly teachers: ReadonlyArray<string>;
}

export interface TermSlipProps {
  readonly subjects: ReadonlyArray<Subject>;
  readonly said: ReadonlyArray<TermText.Said>;
  /** `TermText.more` holds. */
  readonly more: boolean;
  /** Two new courses of the one missing subject, else none. */
  readonly groups: ReadonlyArray<Group>;
  /** On yellow paper, as something needs the student. */
  readonly yellow: boolean;
  readonly busy: boolean;
  /** Why the last answer wasn't taken. */
  readonly problem?: string | undefined;
  /** "Stimmt so", left out while a course has to be chosen first. */
  readonly onSame?: (() => void) | undefined;
  readonly onPick: (id: string) => void;
  /** "Ändern": the Halbjahr's course step. */
  readonly onChange: () => void;
}

/**
 * The slip on the Übersicht about the new Halbjahr: whether the last courses go on, or which one is
 * missing, with one tap for the answer that fits most.
 */
export function TermSlip({
  subjects,
  said,
  more,
  groups,
  yellow,
  busy,
  problem,
  onSame,
  onPick,
  onChange,
}: TermSlipProps) {
  const { color } = Theme.useTheme();
  const ink = { color: color.paperInk };
  const soft = { color: yellow ? color.paperInk : color.paperSoft };
  const stacked = useLargeFont() ? styles.stacked : null;

  return (
    <Paper
      pattern="ruled"
      tilt={-0.6}
      style={[styles.slip, yellow ? { backgroundColor: color.paperNote } : null]}
    >
      {said.map(({ title, text }, index) => (
        <View key={title}>
          <Text
            variant="headline"
            weight="heavy"
            accessibilityRole="header"
            aria-level={2}
            style={[styles.line, ink]}
          >
            {title}
          </Text>
          {index > 0 || groups.length > 0 ? null : <Subjects subjects={subjects} />}
          {text === undefined ? null : (
            <Text variant="subhead" weight="medium" style={[styles.line, soft]}>
              {text}
            </Text>
          )}
        </View>
      ))}
      {more ? (
        <Text variant="subhead" weight="medium" style={[styles.line, soft]}>
          {TermText.more}
        </Text>
      ) : null}
      {groups.length === 0 ? null : (
        <View style={styles.groups}>
          {groups.map(({ id, course, teachers }) => (
            <Press
              key={id}
              accessibilityRole="button"
              accessibilityLabel={[course, ...teachers].join(", ")}
              disabled={busy}
              onPress={() => onPick(id)}
              style={[
                styles.group,
                stacked,
                { backgroundColor: yellow ? color.paper : color.paperFold },
              ]}
            >
              <Text variant="headline" weight="black" style={{ color: color.paperInk }}>
                {course}
              </Text>
              {teachers.length === 0 ? null : (
                <Text variant="footnote" weight="bold" style={{ color: color.paperSoft }}>
                  {teachers.join(", ")}
                </Text>
              )}
            </Press>
          ))}
        </View>
      )}
      {problem === undefined ? null : (
        <Text
          variant="subhead"
          weight="bold"
          accessibilityLiveRegion="polite"
          style={[styles.line, ink]}
        >
          {problem}
        </Text>
      )}
      <View style={styles.answers}>
        {onSame === undefined ? null : (
          <Button
            kind={yellow ? "note" : "filled"}
            label={TermText.same}
            busy={busy}
            onPress={onSame}
          />
        )}
        <Link label={TermText.change} tone={yellow ? "noteInk" : "accent"} onPress={onChange} />
      </View>
    </Paper>
  );
}

/** The last courses' subjects as stickers, a missing one without its colours. */
function Subjects({ subjects }: Pick<TermSlipProps, "subjects">) {
  const { layout, onLayout } = useLayout();
  const { perRow, size } = StickerRows.fit(subjects.length, layout?.width ?? 0);
  const rows = Arr.chunksOf(subjects, perRow);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={subjects.map(({ name }) => name).join(", ")}
      onLayout={onLayout}
      style={styles.subjects}
    >
      {layout === undefined
        ? null
        : rows.map((row) => (
            <View
              key={row[0].name}
              style={[styles.row, { height: (rows.length === 1 ? 2 : 1.5) * ruledLine }]}
            >
              {row.map(({ name, mark, missing }) =>
                mark.art === undefined ? (
                  <View key={name} style={missing ? styles.gone : null}>
                    <SubjectMarker mark={mark} size={size} />
                  </View>
                ) : (
                  <SubjectSticker key={name} art={mark.art} size={size} grey={missing} />
                ),
              )}
            </View>
          ))}
    </View>
  );
}

const styles = StyleSheet.create({
  slip: { rowGap: 0 },
  line: { lineHeight: ruledLine },
  // One row takes two lines of the paper and two rows three, so the text below stands on its lines.
  subjects: { minHeight: 2 * ruledLine },
  row: { flexDirection: "row", alignItems: "center", columnGap: StickerRows.gap },
  gone: { opacity: 0.45 },
  groups: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: Tokens.space.sm,
    paddingTop: Tokens.space.sm,
  },
  group: {
    flexGrow: 1,
    flexBasis: 120,
    minHeight: Tokens.layout.minTarget,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    paddingVertical: Tokens.space.sm,
    borderRadius: Tokens.radius.cell,
    cursor: "pointer",
  },
  // Side by side, large words would break in the middle.
  stacked: { flexBasis: "100%" },
  answers: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    columnGap: Tokens.space.lg,
    rowGap: Tokens.space.xs,
    paddingTop: Tokens.space.md,
  },
});
