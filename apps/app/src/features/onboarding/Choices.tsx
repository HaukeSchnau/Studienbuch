import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { SubjectSticker } from "@stu/domain-ui/subject/SubjectSticker";
import { Arrive } from "@stu/ui/Arrive";
import { Checkable } from "@stu/ui/Checkable";
import { Paper } from "@stu/ui/Paper";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import * as Option from "effect/Option";
import type { ReactElement } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Onboarding } from "./Onboarding.ts";

export interface CourseTilesProps {
  readonly groups: ReadonlyArray<Onboarding.ElectiveGroup>;
  readonly chosen: ReadonlySet<string>;
  /** The Prüfungsfächer the choice leaves out (`Onboarding.leftOut`), whose tiles say so in amber. */
  readonly missing: ReadonlySet<number>;
  readonly onPress: (group: Onboarding.ElectiveGroup, elective: Onboarding.Elective) => void;
  /** Each group on a sheet of its own, where the step stands on the green. */
  readonly onPaper: boolean;
}

/**
 * The elective courses as stickers under their subject's name, the chosen ones framed. A course of its
 * own is a box to tick. A group of several, such as Kunst and Musik, is one choice under its name
 * ("Kunst oder Musik"). A chosen Prüfungsfach stays, with its group, and one the choice leaves out
 * says so in amber.
 */
export function CourseTiles({ groups, chosen, missing, onPress, onPaper }: CourseTilesProps) {
  const Group = onPaper ? Paper : View;
  const single = groups.filter((group) => group.electives.length === 1);
  const several = groups.filter((group) => group.electives.length > 1);

  const tile = (group: Onboarding.ElectiveGroup, elective: Onboarding.Elective) => {
    const kept = Onboarding.kept(chosen, group);

    return (
      <CourseTile
        key={elective.courseId}
        kind={group.electives.length === 1 ? "checkbox" : "radio"}
        elective={elective}
        on={chosen.has(elective.courseId)}
        missing={Option.exists(elective.examSubject, (each) => missing.has(each))}
        state={Option.match(kept, {
          onNone: () => "free",
          onSome: (each) => (each.courseId === elective.courseId ? "kept" : "blocked"),
        })}
        onPress={() => onPress(group, elective)}
      />
    );
  };

  const singleNotes = single.flatMap((group) => Option.toArray(note(group, chosen)));

  return (
    <>
      {single.length === 0 ? null : (
        <Group style={styles.group}>
          <Tiles wide={single.some(hasLongWord)}>
            {single.flatMap((group) => group.electives.map((elective) => tile(group, elective)))}
          </Tiles>
          {singleNotes.map(({ text }) => (
            <Quiet key={text}>{text}</Quiet>
          ))}
        </Group>
      )}
      {several.map((group) => (
        <Group key={group.key} style={styles.group}>
          <View
            accessibilityRole="radiogroup"
            aria-label={Onboarding.groupLabel(group)}
            style={styles.group}
          >
            <View>
              <Text variant="headline" weight="black">
                {Onboarding.groupLabel(group)}
              </Text>
              {Option.match(note(group, chosen), {
                onNone: () => <Quiet>{hint(group)}</Quiet>,
                onSome: ({ text }) => <Quiet>{text}</Quiet>,
              })}
            </View>
            <Tiles wide={hasLongWord(group)}>
              {group.electives.map((elective) => tile(group, elective))}
            </Tiles>
          </View>
        </Group>
      ))}
    </>
  );
}

/** A name with a word three columns have no room for, such as "Evangelische Religion". */
const hasLongWord = ({ electives }: Onboarding.ElectiveGroup) =>
  electives.some((each) =>
    Onboarding.label(each)
      .split(/[\s-]/)
      .some((word) => word.length > 11),
  );

/**
 * Three tiles to a row on a phone, two when they are `wide` or at 320 points, fewer with large text.
 * The last row keeps the columns of those above; two tiles alone share the row.
 */
function Tiles({
  wide,
  children,
}: {
  readonly wide: boolean;
  readonly children: ReadonlyArray<ReactElement>;
}) {
  const { fontScale } = useWindowDimensions();

  const column = {
    flexBasis: (wide ? 116 : 92) * Math.max(1, fontScale),
    maxWidth: fontScale >= Tokens.layout.largeTextAtFontScale ? "100%" : "50%",
  } as const;

  return (
    <View style={styles.tiles}>
      {children.map((child) => (
        <View key={child.key} style={[styles.column, column]}>
          {child}
        </View>
      ))}
      {children.length > 2
        ? ["second", "third"].map((each) => <View key={each} style={[styles.empty, column]} />)
        : null}
    </View>
  );
}

const hint = (group: Onboarding.ElectiveGroup) =>
  `Wähle ${group.required ? "" : "höchstens "}eins ${group.electives.length === 2 ? "der beiden" : "dieser"} Fächer.`;

/** Why a group holds still: its chosen course is a Prüfungsfach. */
const note = (group: Onboarding.ElectiveGroup, chosen: ReadonlySet<string>) =>
  Option.map(Onboarding.kept(chosen, group), (kept) => ({
    text: `${Onboarding.label(kept)} ist dein Prüfungsfach. Ändern kannst du das unter Noten.`,
  }));

/**
 * One amber line per Prüfungsfach the choice leaves out, saying how the student adds it back.
 * `finish` is the step's button, such as "Fertig".
 */
export function LeftOutNotes({
  leftOut,
  finish,
}: {
  readonly leftOut: ReadonlyArray<Onboarding.LeftOut>;
  readonly finish: string;
}) {
  const { color } = Theme.useTheme();

  return leftOut.map(({ examSubject, subject, addable }) => (
    <Text key={examSubject} variant="footnote" style={{ color: color.warning }}>
      {`${subject} ist dein Prüfungsfach (${GradeText.examSubject(examSubject)}), aber nicht belegt. ${
        addable
          ? "Tippe darauf, um es zu wählen."
          : `Sobald du auf ${finish} getippt hast, kannst du dein Prüfungsfach unter Noten ändern.`
      }`}
    </Text>
  ));
}

/** A quiet line under a group's name. Its colour is that of what it lies on. */
function Quiet({ children }: { readonly children: string }) {
  const { color } = Theme.useTheme();

  return (
    <Text variant="footnote" style={{ color: color.inkSoft }}>
      {children}
    </Text>
  );
}

/** How a course's subject shows: its sticker, or its letters where it has none. */
const markOf = (elective: Onboarding.Elective) =>
  Option.match(elective.subject, {
    onNone: () => SubjectMark.ofCourse(elective.course),
    onSome: SubjectMark.ofSubject,
  });

/** A tile is free to press, a chosen Prüfungsfach that stays (`kept`), or held by one (`blocked`). */
type TileState = "free" | "kept" | "blocked";

function CourseTile({
  kind,
  elective,
  on,
  missing,
  state,
  onPress,
}: {
  readonly kind: "checkbox" | "radio";
  readonly elective: Onboarding.Elective;
  readonly on: boolean;
  /** A course of a Prüfungsfach the choice leaves out. */
  readonly missing: boolean;
  readonly state: TileState;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();
  const haptic = useHaptics();
  const mark = Option.map(elective.examSubject, GradeText.examSubject);

  const second = on
    ? Option.match(mark, {
        onNone: () => elective.course,
        onSome: (p) => `${elective.course} · ${p}`,
      })
    : Option.match(
        Option.filter(mark, () => missing),
        {
          onNone: () => "(nicht belegt)",
          onSome: (p) => `${p} · nicht belegt`,
        },
      );

  return (
    <Checkable
      kind={kind}
      checked={on}
      onPress={() => {
        haptic("tick");
        onPress();
      }}
      disabled={state !== "free"}
      style={() => [
        styles.tile,
        {
          borderColor: on ? color.accent : "transparent",
          backgroundColor: on ? color.accentTint : "transparent",
        },
        // A kept Prüfungsfach reads as chosen, not as greyed out.
        state === "kept" ? styles.kept : null,
      ]}
    >
      {on ? (
        <Arrive from="hop" duration={420}>
          <Sticker elective={elective} />
        </Arrive>
      ) : (
        <View style={styles.small}>
          <Sticker elective={elective} />
        </View>
      )}
      <Text variant="subhead" weight="heavy" style={styles.name}>
        {Onboarding.label(elective)}
      </Text>
      <Text
        variant="footnote"
        weight="medium"
        style={[styles.name, { color: missing && !on ? color.warning : color.inkSoft }]}
      >
        {second}
      </Text>
    </Checkable>
  );
}

function Sticker({ elective }: { readonly elective: Onboarding.Elective }) {
  const { subject } = Theme.useTheme();
  const { art, slot, letters } = markOf(elective);

  return art === undefined ? (
    <View style={[styles.letters, { backgroundColor: subject[slot].fill }]}>
      <Text variant="headline" weight="black" maxFontSizeMultiplier={1} style={styles.white}>
        {letters}
      </Text>
    </View>
  ) : (
    <SubjectSticker art={art} size={56} />
  );
}

const styles = StyleSheet.create({
  group: { gap: Tokens.space.sm },
  tiles: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.xs },
  column: { flexGrow: 1, minWidth: 0 },
  empty: { flexGrow: 1 },
  tile: {
    flexGrow: 1,
    alignItems: "center",
    paddingHorizontal: Tokens.space.xs,
    paddingVertical: Tokens.space.sm,
    borderWidth: 2,
    borderRadius: 20,
  },
  // As wide as the tile, so that a word longer than that breaks.
  name: { alignSelf: "stretch", textAlign: "center" },
  small: { transform: [{ scale: 0.84 }] },
  letters: {
    width: 48,
    height: 48,
    margin: Tokens.space.xs,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  white: { color: "#FFFFFF" },
  kept: { opacity: 1 },
});
