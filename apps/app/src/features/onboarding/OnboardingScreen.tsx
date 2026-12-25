import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  Course,
  type CourseHistory,
  NotebookProfile,
  SchoolClass,
  type CourseOffering,
  Enrollment,
  type Notebook,
  type School,
  type Term,
} from "@stu/core";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { AuthHeading } from "@stu/ui/AuthHeading";
import { Button } from "@stu/ui/Button";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { PillChoice } from "@stu/ui/PillChoice";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { type ReactNode, useEffect, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { AuthShell } from "../../ui/AuthShell.tsx";
import { Scene } from "../../ui/Scene.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { Form, Lead, ProblemBox } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { CardStep, type CardStepProps } from "./CardStep.tsx";
import { CourseTiles, LeftOutNotes } from "./Choices.tsx";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";

export interface OnboardingScreenProps {
  readonly accountId: string;
  /** Not `NoSchool`: the gate lets that student through. */
  readonly reading: Onboarding.Reading;
}

/**
 * The first start after sign-up: a Notfallkarte (D39), then the {@link Choices} that Profil's edit
 * reuses. A new term without a course choice brings the course step back, from last term's. The
 * answers are a draft in the account's database, so a reload or a restart picks up there.
 */
export function OnboardingScreen({ accountId, reading }: OnboardingScreenProps) {
  const draft = useAtomValue(OnboardingState.draft(accountId));
  // Whether the account holds a card, which the card step asks; read here, so one wait covers it.
  const summary = useAtomValue(KeysState.summary(accountId));

  const steps =
    reading._tag === "Ready" && AsyncResult.isSuccess(draft)
      ? Option.some({
          snapshot: reading.snapshot,
          start: Onboarding.next(reading),
          draft: OnboardingState.draftFor(draft.value, reading.snapshot),
        })
      : Option.none();

  const asksForCard = Option.exists(steps, ({ snapshot, draft }) =>
    Onboarding.asksForCard(snapshot, draft.card !== undefined),
  );

  const waiting = Option.isNone(steps) || (asksForCard && AsyncResult.isInitial(summary));
  const waitedLong = useWaitedLong(waiting);

  if (waiting && !waitedLong) {
    return <Scene />;
  }

  return Option.match(steps, {
    onNone: () => <WaitingScene school={reading._tag === "Waiting" && reading.school} />,
    onSome: (ready) =>
      !asksForCard ? (
        <Framed>
          <Choices flow={firstStart} accountId={accountId} {...ready} />
        </Framed>
      ) : AsyncResult.isInitial(summary) ? (
        <WaitingScene school={false} />
      ) : (
        <CardFirst accountId={accountId} summary={summary} {...ready} />
      ),
  });
}

/** The choices' frame, with the way out below. */
function Framed({ children }: { readonly children: ReactNode }) {
  return (
    <AuthShell overTabs>
      {children}
      <View style={styles.signOut}>
        <SignOutButton />
      </View>
    </AuthShell>
  );
}

/** A long wait of the first start, on the way. */
function WaitingScene({ school }: { readonly school: boolean }) {
  return (
    <Scene
      title="Einen Moment …"
      lead={
        school
          ? "Dein Studienbuch holt die Daten deiner Schule. Dafür braucht es einmal Internet."
          : undefined
      }
      action={<SignOutButton />}
    />
  );
}

// A wait shows only the backdrop this long. Most waits end sooner, so the step arrives as the first
// card rather than a short one that re-centres and moves "Abmelden" under a press. Long enough for
// this device's own database, short enough not to look stuck.
const patience = 400;

/** Whether `waiting` has lasted {@link patience} ms. It starts over with each wait. */
export function useWaitedLong(waiting: boolean) {
  const [long, setLong] = useState(false);

  useEffect(() => {
    if (!waiting) return;

    const timer = setTimeout(() => setLong(true), patience);

    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [waiting]);

  return waiting && long;
}

/**
 * Before the notebook's and the school's first rows arrived or its profile opened, or the server's
 * word on the card.
 */
export function Waiting({ school = true }: { readonly school?: boolean }) {
  return (
    <>
      <AuthHeading>Einen Moment …</AuthHeading>
      {school ? (
        <Lead>
          Dein Studienbuch holt die Daten deiner Schule. Dafür braucht es einmal Internet.
        </Lead>
      ) : null}
    </>
  );
}

/**
 * The first start, an edit from Profil, which leaves for Profil once it is saved, or the courses of
 * an ended term from Noten (`courseHistory.record`), which asks only for Jahrgang and courses.
 */
export type Flow =
  | { readonly kind: "start" }
  | ({ readonly kind: "edit" } & Route)
  | ({
      readonly kind: "past";
      /** The term's name, such as "1. Halbjahr 2025/26". */
      readonly name: string;
      /** Its courses come from the history, so "Halbjahr entfernen" shows. */
      readonly removable: boolean;
    } & Route);

/** Steps on a route of their own, which the student can leave while a save runs. */
interface Route {
  readonly saved: () => void;
  /** `useIsOpen` of the route. */
  readonly isOpen: () => boolean;
}

const firstStart: Flow = { kind: "start" };

export interface StepsProps {
  readonly flow: Flow;
  readonly accountId: string;
  readonly snapshot: Onboarding.Snapshot;
  /** The step to show while the draft names none. */
  readonly start: Onboarding.Step;
  readonly draft: OnboardingState.Draft;
}

/**
 * The Notfallkarte first, while the account holds none and the student didn't pass it on this device
 * (`Onboarding.asksForCard`), then the choices. A card a restore loses after that shows in Profil,
 * as it would after the first start.
 */
function CardFirst({
  summary,
  ...props
}: Omit<StepsProps, "flow"> & { readonly summary: CardStepProps["summary"] }) {
  const save = useAtomSet(OnboardingState.draft(props.accountId));

  return Option.exists(AsyncResult.value(summary), NotebookKeys.holdsCard) ? (
    <Framed>
      <Choices flow={firstStart} {...props} />
    </Framed>
  ) : (
    <CardStep
      accountId={props.accountId}
      summary={summary}
      onPassed={(card) => save({ ...props.draft, card })}
    />
  );
}

/**
 * The Flutter app's two steps and the old web's card: who you are (name, Jahrgang, "volljährig"),
 * then Klasse and the elective courses.
 */
export function Choices(props: StepsProps) {
  const { snapshot, start, draft } = props;
  const answers = answersOf(snapshot, draft);
  const canChoose = Option.isSome(answers.term) && answers.levels.length > 0;

  // Without a grade level, as at a school year's first term, the course step has nothing to show.
  // A past term asks for its Jahrgang on the course step.
  const step =
    props.flow.kind === "past"
      ? "courses"
      : canChoose && Option.isSome(answers.gradeLevel)
        ? (draft.step ?? (start === "courses" ? "courses" : "who"))
        : "who";

  return step === "who" ? <WhoStep {...props} canChoose={canChoose} /> : <CoursesStep {...props} />;
}

/** Says when the device can't keep the answers. The steps still show them, but a reload loses them. */
function Unkept({ flow, accountId }: Pick<StepsProps, "flow" | "accountId">) {
  return Option.match(useAtomValue(OnboardingState.draftOf(flow.kind)(accountId).unkept), {
    onNone: () => null,
    onSome: (reason) => <ProblemBox>{RefusalText.sentence({ _tag: reason })}</ProblemBox>,
  });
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
        : Onboarding.tiles(choices, chooser, new Set(draft.chosen.map((id) => Course.Id.make(id)))),
  };
};

function WhoStep(props: StepsProps & { readonly canChoose: boolean }) {
  const { flow, accountId, snapshot, draft, canChoose } = props;
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(OnboardingState.draftOf(flow.kind)(accountId));

  const ready =
    Option.isSome(answers.displayName) && (!canChoose || Option.isSome(answers.gradeLevel));

  return (
    <>
      <AuthHeading>{whoHeading(flow, answers.change)}</AuthHeading>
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
            onChange={(level: School.GradeLevel) => {
              // Pressed again, the Jahrgang keeps the answers given for it.
              if (!Option.contains(answers.gradeLevel, level)) {
                save({ ...draft, gradeLevel: level, classId: null, chosen: null });
              }
            }}
          />
        ) : null}
        <PillChoice
          label="Bist du volljährig?"
          options={adultAnswers}
          value={Option.some(answers.adult)}
          onChange={(adult) => save({ ...draft, adult })}
        />
        <Unkept flow={flow} accountId={accountId} />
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
          <Finish {...props} disabled={!ready} choice={Option.none()} />
        )}
      </Form>
    </>
  );
}

const newTerm = "Neues Halbjahr";

const whoHeading = (flow: Flow, change: boolean) => {
  if (flow.kind === "edit") return "Profil bearbeiten";

  return change ? newTerm : "Willkommen!";
};

const coursesHeading = (flow: Flow, change: boolean, classes: boolean) => {
  if (flow.kind === "past") return `Kurse im ${flow.name}`;

  if (change) return newTerm;

  return classes ? "Klassen und Kurse" : "Kurse";
};

/** What the course step asks for, and at a term's change where its answers come from. */
const coursesLead = (flow: Flow, change: boolean, classes: boolean) => {
  if (flow.kind === "past") return "Welche Kurse hattest du damals?";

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

function CoursesStep(props: StepsProps) {
  const { flow, accountId, snapshot, draft } = props;
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(OnboardingState.draftOf(flow.kind)(accountId));

  return Option.match(answers.term, {
    onNone: () => null,
    onSome: (term) => {
      // The first start and the edit ask for the Jahrgang on the first step.
      const asksForLevel = flow.kind === "past";

      const level = Option.map(answers.gradeLevel, (gradeLevel) => {
        const classes = Onboarding.classesOf(term, gradeLevel);
        const chooser = Onboarding.chooser(term, gradeLevel, answers.classId);
        const chosen = answers.chosen(term, chooser);

        return {
          gradeLevel,
          classes,
          chooser,
          chosen,
          groups: Onboarding.electiveGroups(term, chooser),
          // Until the class is answered, a course its class offers may still come along.
          leftOut: Onboarding.classAnswered(term, chooser)
            ? Onboarding.leftOut(term, chooser, chosen)
            : [],
          ready:
            Onboarding.classAnswered(term, chooser) &&
            Enrollment.unanswered(term.offerings, chooser, chosen).length === 0,
        };
      });

      if (Option.isNone(level) && !asksForLevel) return null;

      // A Jahrgang with one class takes it unasked (`Onboarding.chooser`).
      const asksForClass = Option.exists(level, ({ classes }) => classes.length > 1);

      const choice = Option.flatMap(level, ({ gradeLevel, chooser, chosen }) =>
        Onboarding.choiceChange(term, {
          termId: term.id,
          gradeLevel,
          classId: chooser.classId,
          courseIds: Enrollment.courses(term.offerings, chooser, chosen),
        }),
      );

      const ready = Option.exists(level, (each) => each.ready);

      return (
        <>
          <AuthHeading>{coursesHeading(flow, answers.change, asksForClass)}</AuthHeading>
          <Lead>{coursesLead(flow, answers.change, asksForClass)}</Lead>
          <Form>
            {asksForLevel ? (
              <PillChoice
                label="Jahrgang"
                options={answers.levels.map((each) => ({ value: each, label: String(each) }))}
                value={answers.gradeLevel}
                onChange={(each: School.GradeLevel) => {
                  // Pressed again, the Jahrgang keeps the answers given for it.
                  if (!Option.contains(answers.gradeLevel, each)) {
                    save({ ...draft, gradeLevel: each, classId: null, chosen: null });
                  }
                }}
              />
            ) : null}
            {Option.match(level, {
              onNone: () => null,
              onSome: ({ classes, chooser, chosen, groups, leftOut }) => (
                <>
                  {asksForClass ? (
                    <PillChoice
                      label="Klasse"
                      options={classes.map((each) => ({ value: each.id, label: each.name }))}
                      value={Option.fromNullishOr(chooser.classId)}
                      onChange={(id: string) => {
                        if (id !== chooser.classId) save({ ...draft, classId: id, chosen: null });
                      }}
                    />
                  ) : null}
                  {groups.length === 0 ? null : (
                    <CourseTiles
                      groups={groups}
                      chosen={chosen}
                      missing={new Set(leftOut.map((each) => each.examSubject))}
                      onPress={(group, elective) =>
                        save({ ...draft, chosen: [...Onboarding.choose(chosen, group, elective)] })
                      }
                    />
                  )}
                  <LeftOutNotes
                    leftOut={leftOut}
                    finish={flow.kind === "past" ? "Speichern" : "Fertig"}
                  />
                </>
              ),
            })}
            <Unkept flow={flow} accountId={accountId} />
            {flow.kind === "past" ? (
              <>
                <SavePast
                  accountId={accountId}
                  notebook={snapshot.id}
                  saved={flow.saved}
                  isOpen={flow.isOpen}
                  disabled={!ready}
                  choice={choice}
                />
                {flow.removable ? (
                  <RemovePast
                    accountId={accountId}
                    notebook={snapshot.id}
                    termId={term.id}
                    removed={flow.saved}
                    isOpen={flow.isOpen}
                  />
                ) : null}
              </>
            ) : (
              <>
                <Finish {...props} disabled={!ready} choice={choice} />
                <View style={styles.center}>
                  <Link
                    variant="subhead"
                    label="Zurück"
                    onPress={() => save({ ...draft, step: "who" })}
                  />
                </View>
              </>
            )}
          </Form>
        </>
      );
    },
  });
}

/**
 * "Speichern" for a past term: writes its courses on this device (`courseHistory.record`), then
 * leaves. A refusal, such as a term that holds a Kurswahl by now, stays in the step.
 */
function SavePast({
  accountId,
  notebook,
  saved,
  isOpen,
  disabled,
  choice,
}: {
  readonly accountId: string;
  readonly notebook: Notebook.Id;
  readonly saved: () => void;
  readonly isOpen: () => boolean;
  readonly disabled: boolean;
  readonly choice: Option.Option<Omit<typeof CourseHistory.record.args.Type, "notebook">>;
}) {
  const [result, record] = useAtom(OnboardingState.record(accountId), { mode: "promiseExit" });

  const press = async () => {
    const exit = await record({
      choice: Option.map(choice, (each) => ({ ...each, notebook })),
      open: isOpen,
    });

    if (Exit.isSuccess(exit) && isOpen()) saved();
  };

  return (
    <>
      {Option.match(AsyncResult.error(result), {
        onNone: () => null,
        onSome: (error) => <ProblemBox>{RefusalText.sentence(error)}</ProblemBox>,
      })}
      <Button
        kind="action"
        label="Speichern"
        block
        disabled={disabled}
        busy={result.waiting}
        onPress={() => {
          void press();
        }}
      />
    </>
  );
}

/** "Halbjahr entfernen", after a question that says its grades stay (`courseHistory.remove`). */
function RemovePast({
  accountId,
  notebook,
  termId,
  removed,
  isOpen,
}: {
  readonly accountId: string;
  readonly notebook: Notebook.Id;
  readonly termId: Term.Id;
  readonly removed: () => void;
  readonly isOpen: () => boolean;
}) {
  const confirm = useConfirm();
  const [result, remove] = useAtom(OnboardingState.removePast(accountId), { mode: "promiseExit" });

  const press = async () => {
    if ((await confirm.ask(removeQuestion)) !== "proceed") return;

    const exit = await remove({ notebook, termId, open: isOpen });

    if (Exit.isSuccess(exit) && isOpen()) removed();
  };

  return (
    <>
      {Option.match(AsyncResult.error(result), {
        onNone: () => null,
        onSome: (error) => <ProblemBox>{RefusalText.sentence(error)}</ProblemBox>,
      })}
      <View style={styles.center}>
        <Link
          variant="subhead"
          tone="danger"
          label="Halbjahr entfernen"
          busy={result.waiting}
          onPress={() => {
            void press();
          }}
        />
      </View>
      {confirm.dialog}
    </>
  );
}

const removeQuestion: Question = {
  title: "Halbjahr entfernen?",
  paragraphs: [
    "Seine Kurse verschwinden aus Noten. Noten und Fehlzeiten, die du darin eingetragen hast, bleiben, bis du sie löschst.",
  ],
  proceed: "Entfernen",
};

function Finish({
  flow,
  accountId,
  snapshot,
  draft,
  disabled,
  choice,
}: StepsProps & {
  readonly disabled: boolean;
  /** The second step's course choice if it changed; the first step finishes without one. */
  readonly choice: Option.Option<Omit<typeof Enrollment.set.args.Type, "notebook">>;
}) {
  const answers = answersOf(snapshot, draft);

  const [result, finish] = useAtom(
    flow.kind === "start" ? OnboardingState.finish(accountId) : OnboardingState.edit(accountId),
    { mode: "promiseExit" },
  );

  const press = async (displayName: NotebookProfile.DisplayName) => {
    const exit = await finish({
      notebook: snapshot.id,
      profile: Onboarding.profileChange(snapshot.profile, displayName, answers.adult),
      choice: Option.map(choice, (each) => ({ ...each, notebook: snapshot.id })),
      refused: snapshot.refused,
      open: flow.kind === "start" ? () => true : flow.isOpen,
    });

    // The first start's gate moves on by itself once it reads the answers.
    if (flow.kind === "edit" && Exit.isSuccess(exit) && flow.isOpen()) flow.saved();
  };

  // Both steps show a refused choice, since the first one finishes alone when no term holds today.
  return (
    <>
      {Option.match(snapshot.refused, {
        onNone: () => null,
        onSome: (refused) => <ProblemBox>{RefusalText.sentence(refused.reason)}</ProblemBox>,
      })}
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
          Option.map(answers.displayName, (displayName) => {
            void press(displayName);
          })
        }
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: "center" },
  signOut: { alignItems: "center", marginTop: Tokens.space.lg },
});
