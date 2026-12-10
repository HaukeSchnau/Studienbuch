import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  Course,
  NotebookProfile,
  SchoolClass,
  type CourseOffering,
  Enrollment,
  type School,
} from "@stu/core";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { PillChoice } from "@stu/ui/PillChoice";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { Keyboard, StyleSheet, View } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { Form, Lead, ProblemBox } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { CardStep } from "./CardStep.tsx";
import { CourseTiles } from "./Choices.tsx";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";

export interface OnboardingScreenProps {
  readonly accountId: string;
  /** Not `NoSchool`: the gate lets that student through. */
  readonly reading: Onboarding.Reading;
}

/**
 * The first start after sign-up, in the Flutter app's two steps and the old web's card: who you
 * are (name, Jahrgang, "volljährig"), then Klasse and the elective courses. A Notfallkarte comes
 * first (D39). A new term without a course choice brings the course step back, from last term's.
 * The answers are a draft in the account's database, so a reload or a restart picks up there.
 */
export function OnboardingScreen({ accountId, reading }: OnboardingScreenProps) {
  const draft = useAtomValue(OnboardingState.draft(accountId));

  return (
    <AuthShell>
      {reading._tag !== "Ready" || !AsyncResult.isSuccess(draft) ? (
        <Waiting />
      ) : (
        <Steps
          accountId={accountId}
          snapshot={reading.snapshot}
          start={Onboarding.next(reading)}
          draft={OnboardingState.draftFor(
            draft.value,
            Option.map(reading.snapshot.term, (term) => term.id),
          )}
        />
      )}
      <View style={styles.signOut}>
        <SignOutButton />
      </View>
    </AuthShell>
  );
}

/** Before the notebook's and the school's first rows arrived, or the server's word on the card. */
function Waiting({ school = true }: { readonly school?: boolean }) {
  return (
    <>
      <AuthHeading>Einen Moment …</AuthHeading>
      {school ? <Lead>Dein Studienbuch holt gerade die Daten deiner Schule.</Lead> : null}
    </>
  );
}

interface StepsProps {
  readonly accountId: string;
  readonly snapshot: Onboarding.Snapshot;
  readonly start: Onboarding.Step;
  readonly draft: OnboardingState.Draft;
}

/**
 * The Notfallkarte first, unless the student passed it on this device (`Onboarding.asksForCard`).
 * A card a restore loses after that shows in Profil, as it would after the first start.
 */
function Steps(props: StepsProps) {
  return Onboarding.asksForCard(props.snapshot, props.draft.card !== undefined) ? (
    <CardFirst {...props} />
  ) : (
    <Choices {...props} />
  );
}

/** The card step while the account holds no card, then the choices. */
function CardFirst(props: StepsProps) {
  const summary = useAtomValue(KeysState.summary(props.accountId));
  const save = useAtomSet(OnboardingState.draft(props.accountId));

  if (AsyncResult.isInitial(summary)) return <Waiting school={false} />;

  return Option.exists(AsyncResult.value(summary), NotebookKeys.holdsCard) ? (
    <Choices {...props} />
  ) : (
    <CardStep
      accountId={props.accountId}
      summary={summary}
      onPassed={(card) => save({ ...props.draft, card })}
    />
  );
}

function Choices({ accountId, snapshot, start, draft }: StepsProps) {
  const answers = answersOf(snapshot, draft);
  const canChoose = Option.isSome(answers.term) && answers.levels.length > 0;

  // Without a grade level, as at a school year's first term, the course step has nothing to show.
  const step =
    canChoose && Option.isSome(answers.gradeLevel)
      ? (draft.step ?? (start === "courses" ? "courses" : "who"))
      : "who";

  return step === "who" ? (
    <WhoStep accountId={accountId} snapshot={snapshot} draft={draft} canChoose={canChoose} />
  ) : (
    <CoursesStep accountId={accountId} snapshot={snapshot} draft={draft} />
  );
}

const decodeName = Schema.decodeUnknownOption(NotebookProfile.DisplayName);

/** The answers: the draft's where the student gave one, otherwise what the notebook holds. */
const answersOf = (snapshot: Onboarding.Snapshot, draft: OnboardingState.Draft) => {
  const term = snapshot.term;
  const earlier = Option.flatMap(term, Onboarding.earlier);
  const levels = Option.match(term, { onNone: () => [], onSome: Onboarding.gradeLevels });
  const name = draft.name ?? snapshot.profile.displayName ?? "";

  const gradeLevel = Option.orElse(Option.fromNullishOr(draft.gradeLevel), () =>
    Option.orElse(
      Option.map(earlier, (each) => each.gradeLevel),
      () => (levels.length === 1 ? Option.fromNullishOr(levels[0]) : Option.none()),
    ),
  );

  const classId = Option.map(
    Option.orElse(Option.fromNullishOr(draft.classId), () =>
      Option.flatMap(earlier, (each) => Option.fromNullishOr(each.classId)),
    ),
    (id) => SchoolClass.Id.make(id),
  );

  return {
    term,
    levels,
    change: Option.exists(term, Onboarding.isChange),
    name,
    displayName: decodeName(name.trim()),
    adult: draft.adult ?? snapshot.profile.adult ?? false,
    gradeLevel,
    classId,
    chosen: (choices: Onboarding.TermChoices, chooser: CourseOffering.Chooser) =>
      draft.chosen === null
        ? Onboarding.startingChoice(choices, chooser)
        : new Set(draft.chosen.map((id) => Course.Id.make(id))),
  };
};

function WhoStep({
  accountId,
  snapshot,
  draft,
  canChoose,
}: Omit<StepsProps, "start"> & { readonly canChoose: boolean }) {
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(OnboardingState.draft(accountId));

  const ready =
    Option.isSome(answers.displayName) && (!canChoose || Option.isSome(answers.gradeLevel));

  return (
    <>
      <AuthHeading>{answers.change ? newTerm : "Willkommen!"}</AuthHeading>
      <Lead>Ein Spitzname geht auch. Den Namen kennen nur deine Geräte.</Lead>
      <Form>
        <Field
          pill
          label="Wie soll die App dich nennen?"
          value={answers.name}
          onChangeText={(name) => save({ ...draft, name })}
          autoComplete="nickname"
          textContentType="nickname"
          autoCorrect={false}
          maxLength={80}
          returnKeyType="next"
          onSubmitEditing={() => Keyboard.dismiss()}
        />
        {canChoose ? (
          <PillChoice
            label="Jahrgang"
            options={answers.levels.map((level) => ({ value: level, label: String(level) }))}
            value={answers.gradeLevel}
            onChange={(level: School.GradeLevel) =>
              save({ ...draft, gradeLevel: level, classId: null, chosen: null })
            }
          />
        ) : null}
        <PillChoice
          label="Bist du volljährig?"
          options={adultAnswers}
          value={Option.some(answers.adult)}
          onChange={(adult) => save({ ...draft, adult })}
        />
        {canChoose ? (
          <Button
            kind="action"
            label="Weiter"
            block
            disabled={!ready}
            onPress={() => {
              Keyboard.dismiss();
              save({ ...draft, step: "courses" });
            }}
          />
        ) : (
          <Finish accountId={accountId} snapshot={snapshot} draft={draft} disabled={!ready} />
        )}
      </Form>
    </>
  );
}

const newTerm = "Neues Halbjahr";

/** What the course step asks for, and at a term's change where its answers come from. */
const coursesLead = (change: boolean, classes: boolean) => {
  if (!change) {
    return classes
      ? "Bitte wähle deine Klasse und die Wahlpflichtkurse aus, die du belegst."
      : "Bitte wähle die Fächer aus, die du belegst.";
  }

  return classes
    ? "Deine Klasse und deine Kurse aus dem letzten Halbjahr sind schon gewählt, soweit es sie noch gibt. Prüfe sie und tippe auf Fertig."
    : "Deine Kurse aus dem letzten Halbjahr sind schon gewählt, soweit es sie noch gibt. Prüfe sie und tippe auf Fertig.";
};

/** Asked as a question with a visible answer, so nobody reads it as consent (D87). */
const adultAnswers = [
  { value: true, label: "Ja" },
  { value: false, label: "Nein" },
];

function CoursesStep({ accountId, snapshot, draft }: Omit<StepsProps, "start">) {
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(OnboardingState.draft(accountId));

  return Option.match(Option.all([answers.term, answers.gradeLevel]), {
    onNone: () => null,
    onSome: ([term, gradeLevel]) => {
      const classes = Onboarding.classesOf(term, gradeLevel);

      const chooser = Onboarding.chooser(term, gradeLevel, answers.classId);
      const groups = Onboarding.electiveGroups(term, chooser);
      const chosen = answers.chosen(term, chooser);

      const ready =
        Onboarding.classAnswered(term, chooser) &&
        Enrollment.unanswered(term.offerings, chooser, chosen).length === 0;

      return (
        <>
          <AuthHeading>
            {answers.change ? newTerm : classes.length === 0 ? "Kurse" : "Klassen und Kurse"}
          </AuthHeading>
          <Lead>{coursesLead(answers.change, classes.length > 0)}</Lead>
          <Form>
            {classes.length === 0 ? null : (
              <PillChoice
                label="Klasse"
                options={classes.map((each) => ({ value: each.id, label: each.name }))}
                value={Option.fromNullishOr(chooser.classId)}
                onChange={(id: string) => save({ ...draft, classId: id, chosen: null })}
              />
            )}
            {groups.length === 0 ? null : (
              <CourseTiles
                groups={groups}
                chosen={chosen}
                onPress={(group, elective) =>
                  save({ ...draft, chosen: [...Onboarding.choose(chosen, group, elective)] })
                }
              />
            )}
            {Option.match(snapshot.refused, {
              onNone: () => null,
              onSome: (refused) => <ProblemBox>{RefusalText.sentence(refused.reason)}</ProblemBox>,
            })}
            <Finish
              accountId={accountId}
              snapshot={snapshot}
              draft={draft}
              disabled={!ready}
              choice={{
                termId: term.id,
                gradeLevel,
                classId: chooser.classId,
                courseIds: Enrollment.courses(term.offerings, chooser, chosen),
              }}
            />
            <View style={styles.center}>
              <Link
                variant="subhead"
                label="Zurück"
                onPress={() => save({ ...draft, step: "who" })}
              />
            </View>
          </Form>
        </>
      );
    },
  });
}

function Finish({
  accountId,
  snapshot,
  draft,
  disabled,
  choice,
}: Omit<StepsProps, "start"> & {
  readonly disabled: boolean;
  /** The course choice of the second step; the first step finishes without one. */
  readonly choice?: Omit<typeof Enrollment.set.args.Type, "notebook">;
}) {
  const answers = answersOf(snapshot, draft);
  const [result, finish] = useAtom(OnboardingState.finish(accountId));

  return (
    <>
      {Option.match(AsyncResult.error(result), {
        onNone: () => null,
        onSome: (error) => <ProblemBox>{RefusalText.sentence(error)}</ProblemBox>,
      })}
      <Button
        kind="action"
        label="Fertig"
        block
        disabled={disabled}
        busy={result.waiting}
        onPress={() =>
          Option.map(answers.displayName, (displayName) =>
            finish({
              notebook: snapshot.id,
              profile: Onboarding.profileChange(snapshot.profile, displayName, answers.adult),
              choice: Option.map(Option.fromNullishOr(choice), (each) => ({
                ...each,
                notebook: snapshot.id,
              })),
              refused: snapshot.refused,
            }),
          )
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center" },
  signOut: { alignItems: "center", marginTop: 20 },
});
