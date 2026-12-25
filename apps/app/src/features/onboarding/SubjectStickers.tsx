import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { SubjectSticker } from "@stu/domain-ui/subject/SubjectSticker";
import { Frame } from "@stu/ui/Frame";
import { Checkable } from "@stu/ui/Checkable";
import { Fold } from "@stu/ui/Fold";
import { Icon } from "@stu/ui/Icon";
import { Link } from "@stu/ui/Link";
import { Paper } from "@stu/ui/Paper";
import { Press } from "@stu/ui/Press";
import { Swell } from "@stu/ui/Swell";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useAnnounceStatus } from "@stu/ui/useAnnounce";
import { useLayout } from "@stu/ui/useLayout";
import type { Course as CoreCourse } from "@stu/core";
import * as Option from "effect/Option";
import type { ReactNode } from "react";
import { StyleSheet, useWindowDimensions, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { useOptions } from "../../ui/useOptions.ts";
import { useShown } from "../../ui/useShown.ts";
import { beside, columns } from "./sticker-columns.ts";
import { SubjectChoice } from "./SubjectChoice.ts";
import { type Opened, useOpenSubject } from "./useOpenSubject.ts";
import { useReturnedFocus } from "./useReturnedFocus.ts";

type Chosen = ReadonlySet<CoreCourse.Id>;

export interface SubjectStickersProps {
  readonly choices: SubjectChoice.Choices;
  readonly chosen: Chosen;
  /** The Prüfungsfächer the choice leaves out (`Onboarding.leftOut`), whose stickers say so in amber. */
  readonly missing: ReadonlySet<number>;
  readonly onChange: (chosen: Chosen) => void;
  /** Each choice on a sheet of its own, where the step stands on the green. */
  readonly onPaper: boolean;
}

/**
 * Every subject on offer once, as a sticker: pale until the student takes it, then in full colour with
 * its course and teacher below. One course on offer is taken and left with a tap. Several unfold under
 * the row, and a tap on one takes it and folds them up. An elective group such as "Kunst oder Musik"
 * is a choice of its own below.
 */
export function SubjectStickers({ choices, chosen, onPaper, ...props }: SubjectStickersProps) {
  const { color } = Theme.useTheme();
  const Sheet = onPaper ? Paper : View;
  const sheet = onPaper ? [styles.paper, { backgroundColor: color.paper }] : null;
  const unfolding = useOpenSubject();

  const stickers = (subjects: ReadonlyArray<SubjectChoice.Subject>, place: string) => (
    <Stickers
      {...props}
      {...unfolding}
      choices={choices}
      onPaper={onPaper}
      subjects={subjects}
      place={place}
      chosen={chosen}
    />
  );

  return (
    <>
      {choices.own.length === 0 ? null : (
        <Sheet style={sheet}>
          <View style={styles.group}>
            {stickers(choices.own, "own")}
            {keptNotes(choices.own, chosen).map((note) => (
              <View key={note} style={onPaper ? styles.head : null}>
                <Quiet onPaper={onPaper}>{note}</Quiet>
              </View>
            ))}
          </View>
        </Sheet>
      )}
      {choices.groups.map((group) => (
        <Sheet key={group.key} style={sheet}>
          <View role="group" aria-label={group.label} style={styles.group}>
            <View style={onPaper ? styles.head : null}>
              <Text variant="headline" weight="black">
                {group.label}
              </Text>
              {[...keptNotes(group.subjects, chosen), hint(group)].slice(0, 1).map((note) => (
                <Quiet key={note} onPaper={onPaper}>
                  {note}
                </Quiet>
              ))}
            </View>
            {stickers(group.subjects, group.key)}
          </View>
        </Sheet>
      ))}
    </>
  );
}

const hint = ({ required, subjects }: SubjectChoice.Group) =>
  `Wähle ${required ? "" : "höchstens "}eins ${subjects.length === 2 ? "der beiden" : "dieser"} Fächer.`;

/** The colours of what the stickers lie on: a sheet, which is darker in the dark, or Profil's card. */
const lookOf = (color: Tokens.Palette, onPaper: boolean) =>
  onPaper
    ? {
        ground: color.paper,
        ink: color.paperInk,
        soft: color.paperSoft,
        warning: color.paperWarning,
        fold: color.paperFold,
      }
    : {
        ground: color.surface,
        ink: color.ink,
        soft: color.inkSoft,
        warning: color.warning,
        fold: color.unfolded,
      };

type StickersProps = SubjectStickersProps &
  ReturnType<typeof useOpenSubject> & {
    readonly subjects: ReadonlyArray<SubjectChoice.Subject>;
    /** Tells a subject here from the same one in another group. */
    readonly place: string;
  };

/** The subjects in rows, each row with the choice of one of them unfolded below. */
function Stickers({ subjects, place, opened, closing, open, close, ...props }: StickersProps) {
  const { choices, chosen, missing, focus, onChange, onPaper } = props;
  const { fontScale } = useWindowDimensions();
  const { width } = Frame.useFrame();
  const { layout, onLayout } = useLayout();
  const haptic = useHaptics();

  const across = columns(
    subjects.map(({ name }) => name),
    layout?.width ?? Math.min(width, Tokens.layout.phoneWidth) - 2 * Tokens.space.xl,
    fontScale,
  );

  const keyOf = (subject: SubjectChoice.Subject) => `${place} ${subject.key}`;

  const choose = (next: Option.Option<Chosen>) =>
    Option.match(next, {
      onNone: () => undefined,
      onSome: (each) => {
        haptic("tick");
        onChange(each);
      },
    });

  const press = (subject: SubjectChoice.Subject, index: number) => {
    const key = keyOf(subject);
    const [only, ...more] = subject.courses;

    if (only !== undefined && more.length === 0) {
      choose(
        chosen.has(only.courseId)
          ? SubjectChoice.leave(choices, chosen, subject)
          : SubjectChoice.take(choices, chosen, subject, only),
      );

      return;
    }

    haptic("light");

    if (opened?.key === key) close(false);
    else {
      const { length } = SubjectChoice.taken(subject, chosen);

      const row = Math.floor(index / across);
      // One that still folds up springs back.
      const latest = opened ?? closing;
      const before = subjects.findIndex((each) => keyOf(each) === latest?.key);
      const last = latest?.fold ?? 0;
      const fold = before >= 0 && Math.floor(before / across) === row ? last : last + 1;

      open({ key, two: length > 1, taken: length > 0, fold });
    }
  };

  const share = `${String(100 / across)}%` as const;

  /** The choice unfolded below the row that ends with the subject at `index`, if one is. */
  const unfolded = (index: number) => {
    const start = index - (index % across);
    const row = subjects.slice(start, start + across);
    const at = (each: Opened | undefined) => row.findIndex((s) => keyOf(s) === each?.key);
    const shown = at(opened) >= 0 ? opened : at(closing) >= 0 ? closing : undefined;
    const column = at(shown);
    const subject = row[column];

    if (index !== start + row.length - 1 || shown === undefined || subject === undefined)
      return null;

    const { length } = SubjectChoice.taken(subject, chosen);

    return (
      <View key={`fold ${String(shown.fold)}`} style={styles.unfolded}>
        <Fold arrives open={shown === opened}>
          <Courses
            // Other courses, or boxes in place of one choice, take the focus anew.
            key={`${shown.key} ${String(shown.two)}`}
            subject={subject}
            choices={choices}
            chosen={chosen}
            onPaper={onPaper}
            two={shown.two}
            // As it folds up it stays as it was.
            offersMore={shown.taken && (shown !== opened || length > 0)}
            arrives={focus?.to === "courses" && focus.key === shown.key}
            corner={{ first: column === 0, last: column === across - 1 }}
            onTake={(course) => {
              const next = shown.two
                ? SubjectChoice.toggle(choices, chosen, subject, course)
                : SubjectChoice.take(choices, chosen, subject, course);

              choose(next);

              if (!shown.two) close(true);
            }}
            onLeave={() => {
              choose(SubjectChoice.leave(choices, chosen, subject));
              close(true);
            }}
            onTwo={() => open({ ...shown, two: true })}
          />
        </Fold>
      </View>
    );
  };

  // All side by side in one line that wraps, the unfolded choice among them. So a subject the school
  // adds moves the others along without mounting them anew, and what is in use keeps the focus.
  return (
    <View onLayout={onLayout} style={styles.stickers}>
      {subjects.flatMap((subject, index) => [
        <Sticker
          key={keyOf(subject)}
          subject={subject}
          chosen={chosen}
          missing={missing}
          onPaper={onPaper}
          barred={isBarred(choices, subject, chosen)}
          width={share}
          open={opened?.key === keyOf(subject)}
          returned={focus?.to === "sticker" && focus.key === keyOf(subject)}
          tilt={tilts[index % tilts.length] ?? 0}
          onPress={() => press(subject, index)}
        />,
        unfolded(index),
      ])}
    </View>
  );
}

/**
 * Whether a subject with one course can't be taken, as beside a chosen Prüfungsfach of its group. One
 * that is taken and can't be left stays a button, so that the press that took it keeps the focus.
 */
const isBarred = (
  choices: SubjectChoice.Choices,
  subject: SubjectChoice.Subject,
  chosen: Chosen,
) => {
  const [only, ...more] = subject.courses;

  return (
    only !== undefined &&
    more.length === 0 &&
    !chosen.has(only.courseId) &&
    Option.isNone(SubjectChoice.take(choices, chosen, subject, only))
  );
};

/** A subject: its sticker, its name, and what the student takes of it or could. */
function Sticker({
  subject,
  chosen,
  missing,
  onPaper,
  barred,
  open,
  returned,
  tilt,
  width,
  onPress,
}: {
  readonly subject: SubjectChoice.Subject;
  readonly chosen: Chosen;
  readonly missing: ReadonlySet<number>;
  readonly onPaper: boolean;
  /** It can't be taken (`isBarred`). */
  readonly barred: boolean;
  readonly open: boolean;
  /** Its choice just closed, so it takes the focus back. */
  readonly returned: boolean;
  /** How it lies once it's taken, in degrees. */
  readonly tilt: number;
  /** Its share of the row. */
  readonly width: `${string}%`;
  readonly onPress: () => void;
}) {
  const { color } = Theme.useTheme();
  const look = lookOf(color, onPaper);
  const ref = useReturnedFocus(returned);
  const taken = SubjectChoice.taken(subject, chosen);
  const on = taken.length > 0;
  const several = subject.courses.length > 1;

  const mark = Option.firstSomeOf((on ? taken : subject.courses).map((each) => each.examSubject));
  const exam = Option.map(mark, GradeText.examSubject);
  const leftOut = !on && Option.exists(mark, (each) => missing.has(each));

  const offer = several
    ? `${String(subject.courses.length)} Kurse`
    : (subject.courses[0]?.course ?? "");

  const below = on
    ? [
        // Two courses fill the line without their teachers.
        taken.map(taken.length > 1 ? ({ course }) => course : named).join(" + "),
        ...Option.toArray(exam),
      ].join(" · ")
    : leftOut
      ? [...Option.toArray(exam), "nicht belegt"].join(" · ")
      : offer;

  const label = [
    subject.name,
    ...(on ? [taken.map(spoken).join(" und ")] : several ? [] : subject.courses.map(spoken)),
    ...(on || leftOut ? Option.toArray(exam) : []),
    ...(leftOut ? ["nicht belegt"] : []),
    ...(several ? [`${offer} zur Wahl`] : []),
  ].join(", ");

  return (
    <Press
      ref={ref}
      gives="cell"
      accessibilityRole="button"
      accessibilityLabel={label}
      // The browser announces a pressed button, VoiceOver and TalkBack a selected one.
      aria-pressed={several ? undefined : on}
      aria-expanded={several ? open : undefined}
      accessibilityState={several ? { expanded: open } : { selected: on }}
      disabled={barred}
      onPress={onPress}
      style={[
        styles.sticker,
        { width },
        open ? [styles.open, { backgroundColor: look.fold }] : null,
      ]}
    >
      <View>
        <Swell size={on ? 1 : pale.scale} style={on ? null : styles.pale}>
          <View style={on ? { transform: [{ rotate: `${String(tilt)}deg` }] } : null}>
            <Drawn subject={subject} />
          </View>
        </Swell>
        <Swell size={on ? 1 : 0} style={styles.tick}>
          <View
            style={[styles.tickDisc, { backgroundColor: color.accent, borderColor: look.ground }]}
          >
            <Icon name="check" color={color.onAccent} size={13} />
          </View>
        </Swell>
      </View>
      <Text
        variant="subhead"
        weight="heavy"
        style={[styles.name, { color: on ? look.ink : look.soft }]}
      >
        {subject.name}
      </Text>
      <Text
        variant="footnote"
        weight="bold"
        style={[styles.name, { color: leftOut ? look.warning : look.soft }]}
      >
        {below}
      </Text>
    </Press>
  );
}

/** "MA1 · Brandt", or the course alone while nobody is known to teach it. */
const named = ({ course, teachers }: SubjectChoice.Course) =>
  teachers.length === 0 ? course : `${course} · ${teachers.join(", ")}`;

const spoken = ({ course, teachers }: SubjectChoice.Course) =>
  teachers.length === 0 ? course : `${course} bei ${teachers.join(" und ")}`;

function Drawn({ subject: { courses, name } }: { readonly subject: SubjectChoice.Subject }) {
  const { subject } = Theme.useTheme();
  const known = Option.firstSomeOf(courses.map((course) => course.subject));

  const { art, slot, letters } = Option.match(known, {
    onNone: () => SubjectMark.ofCourse(name),
    onSome: SubjectMark.ofSubject,
  });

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

/** The courses of an open subject, joined to its sticker above. */
function Courses({
  subject,
  choices,
  chosen,
  onPaper,
  two,
  offersMore,
  arrives,
  corner,
  onTake,
  onLeave,
  onTwo,
}: {
  readonly subject: SubjectChoice.Subject;
  readonly choices: SubjectChoice.Choices;
  readonly chosen: Chosen;
  readonly onPaper: boolean;
  readonly two: boolean;
  /** To leave the subject, or to take a second course. */
  readonly offersMore: boolean;
  /** A press just opened it, so it takes the focus and comes into view. */
  readonly arrives: boolean;
  /** Where the sticker's column meets a corner, which is then square. */
  readonly corner: { readonly first: boolean; readonly last: boolean };
  readonly onTake: (course: SubjectChoice.Course) => void;
  readonly onLeave: () => void;
  readonly onTwo: () => void;
}) {
  const { color } = Theme.useTheme();
  const look = lookOf(color, onPaper);
  const shown = useShown(arrives, opens);
  const { heading, options } = useOptions(arrives, opens);
  const large = useWindowDimensions().fontScale >= Tokens.layout.largeTextAtFontScale;
  const question = two ? "In welchen Kursen bist du?" : "In welchem Kurs bist du?";
  const tone = onPaper ? "paper" : "action";
  const leaves = Option.isSome(SubjectChoice.leave(choices, chosen, subject));

  return (
    <View
      ref={shown}
      style={[
        styles.courses,
        { backgroundColor: look.fold },
        corner.first ? styles.firstCorner : null,
        corner.last ? styles.lastCorner : null,
      ]}
    >
      <View ref={heading} accessible>
        <Text variant="callout" weight="heavy">
          {question}
        </Text>
      </View>
      <View
        ref={options}
        role={two ? "group" : "radiogroup"}
        aria-label={`${subject.name}: ${question}`}
        style={styles.options}
      >
        {subject.courses.map((course) => {
          const taken = chosen.has(course.courseId);
          const ink = taken ? color.onAccent : color.ink;

          const next = two
            ? SubjectChoice.toggle(choices, chosen, subject, course)
            : SubjectChoice.take(choices, chosen, subject, course);

          return (
            <Checkable
              key={course.courseId}
              kind={two ? "checkbox" : "radio"}
              checked={taken}
              label={spoken(course)}
              disabled={Option.isNone(next)}
              onPress={() => onTake(course)}
              style={() => [
                styles.course,
                large ? styles.wholeRow : null,
                { backgroundColor: taken ? color.accent : color.surface },
              ]}
            >
              <Text variant="headline" weight="black" style={{ color: ink }}>
                {course.course}
              </Text>
              {course.teachers.length === 0 ? null : (
                <Text
                  variant="footnote"
                  weight="bold"
                  style={{ color: taken ? color.onAccent : color.inkSoft }}
                >
                  {course.teachers.join(", ")}
                </Text>
              )}
            </Checkable>
          );
        })}
        {subject.courses.length % 2 === 1 && !large ? <View style={styles.half} /> : null}
      </View>
      {two || !offersMore ? null : (
        <View style={styles.links}>
          {leaves ? (
            <Link variant="subhead" tone={tone} label="Nicht belegt" onPress={onLeave} />
          ) : null}
          {SubjectChoice.holdsTwo(subject) ? (
            <Link variant="subhead" tone={tone} label="Ich bin in zwei Kursen" onPress={onTwo} />
          ) : null}
        </View>
      )}
    </View>
  );
}

/** How long a choice takes to unfold far enough to scroll to its end, in ms. */
const opens = 420;

/** One line per subject that has to stay: its chosen course is a Prüfungsfach. */
const keptNotes = (subjects: ReadonlyArray<SubjectChoice.Subject>, chosen: Chosen) =>
  subjects.flatMap((subject) =>
    SubjectChoice.taken(subject, chosen).some((each) => Option.isSome(each.examSubject))
      ? [`${subject.name} ist dein Prüfungsfach. Ändern kannst du das unter Noten.`]
      : [],
  );

/**
 * The button that ends the step, with `beside` it how far the choice is (`SubjectChoice.progress`):
 * one thing at a time, so that the line stays beside the button.
 */
export function Progress({
  beside,
  children,
}: Pick<SubjectChoice.Progress, "beside"> & { readonly children: ReactNode }) {
  const large = useWindowDimensions().fontScale >= Tokens.layout.largeTextAtFontScale;

  useAnnounceStatus(beside);

  return (
    <View style={[styles.progress, large ? styles.stacked : null]}>
      {beside === undefined ? null : (
        <Text
          variant="footnote"
          weight="heavy"
          accessibilityLiveRegion="polite"
          style={[styles.beside, beside.length > 20 ? null : styles.short]}
        >
          {beside}
        </Text>
      )}
      <View style={styles.button}>{children}</View>
    </View>
  );
}

/** A quiet line. */
function Quiet({ onPaper, children }: { readonly onPaper: boolean; readonly children: string }) {
  const { color } = Theme.useTheme();

  return (
    <Text variant="footnote" style={{ color: lookOf(color, onPaper).soft }}>
      {children}
    </Text>
  );
}

/** How a subject looks that isn't taken. */
const pale = { scale: 0.88, opacity: 0.5 };

/** Taken stickers lie as if someone had put them down, each a little differently. */
const tilts = [-3, 2, -2, 3, 0];

const joined = 16;

const styles = StyleSheet.create({
  paper: { paddingHorizontal: Tokens.space.sm },
  head: { paddingHorizontal: Tokens.space.md },
  group: { gap: Tokens.space.sm },
  stickers: { flexDirection: "row", flexWrap: "wrap" },
  unfolded: { width: "100%" },
  sticker: {
    alignItems: "center",
    minHeight: 118,
    paddingHorizontal: beside,
    paddingVertical: Tokens.space.sm,
    borderRadius: joined,
    cursor: "pointer",
  },
  open: { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 },
  pale: { opacity: pale.opacity },
  tick: { position: "absolute", top: -4, right: -7 },
  tickDisc: {
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    alignItems: "center",
    justifyContent: "center",
  },
  // As wide as the column, so that a word longer than that breaks.
  name: { alignSelf: "stretch", textAlign: "center" },
  letters: {
    width: 48,
    height: 48,
    margin: Tokens.space.xs,
    borderRadius: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  white: { color: "#FFFFFF" },
  courses: {
    gap: Tokens.space.sm,
    marginBottom: Tokens.space.sm,
    padding: Tokens.space.md,
    borderRadius: joined,
  },
  firstCorner: { borderTopLeftRadius: 0 },
  lastCorner: { borderTopRightRadius: 0 },
  options: { flexDirection: "row", flexWrap: "wrap", gap: Tokens.space.sm },
  course: {
    flexBasis: "45%",
    flexGrow: 1,
    minHeight: 58,
    justifyContent: "center",
    paddingHorizontal: Tokens.space.md,
    paddingVertical: Tokens.space.sm,
    borderRadius: 14,
  },
  // An odd last course keeps its half of the row.
  half: { flexBasis: "45%", flexGrow: 1 },
  wholeRow: { flexBasis: "100%" },
  progress: { flexDirection: "row", alignItems: "center", gap: Tokens.space.md },
  stacked: { flexDirection: "column", alignItems: "stretch" },
  beside: { flexShrink: 1 },
  // A count, larger than what still has to be chosen.
  short: { fontSize: Tokens.type.callout.size, lineHeight: Tokens.type.callout.line },
  button: { flexGrow: 1, minWidth: "50%" },
  links: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    columnGap: Tokens.space.lg,
  },
});
