import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import {
  Course,
  type CourseHistory,
  type NotebookProfile,
  SchoolClass,
  type CourseOffering,
  Enrollment,
  type Notebook,
  type Term,
} from "@stu/core";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { SubjectArt } from "@stu/domain-ui/subject/SubjectArt";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { Button } from "@stu/ui/Button";
import { Dial } from "@stu/ui/Dial";
import { Field } from "@stu/ui/Field";
import { Link } from "@stu/ui/Link";
import { Paper } from "@stu/ui/Paper";
import { PillChoice } from "@stu/ui/PillChoice";
import { Text } from "@stu/ui/Text";
import { Theme } from "@stu/ui/Theme";
import { Tokens } from "@stu/ui/Tokens";
import { useFocusOnMount } from "@stu/ui/useFocusOnMount";
import { useReducedMotion } from "@stu/ui/useReducedMotion";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import type { Href } from "expo-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Keyboard, StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { NotebookCover, opens } from "../../ui/NotebookCover.tsx";
import { Scene, SceneBody } from "../../ui/Scene.tsx";
import { StepPage } from "../../ui/StepPage.tsx";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { ProblemBox, SkyLink } from "../account/AccountForm.tsx";
import { SignOutButton } from "../account/SignOutButton.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { CardStep, type CardStepProps } from "./CardStep.tsx";
import { LeftOutNotes } from "./Choices.tsx";
import { around, useEnding } from "./EndScene.tsx";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";
import { SubjectChoice } from "./SubjectChoice.ts";
import { Progress, SubjectStickers } from "./SubjectStickers.tsx";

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
    return <Scene corner={<SignOutButton link />} />;
  }

  return Option.match(steps, {
    onNone: () => <WaitingScene school={reading._tag === "Waiting" && reading.school} />,
    onSome: (ready) =>
      !asksForCard ? (
        <Choices flow={firstStart} accountId={accountId} {...ready} />
      ) : AsyncResult.isInitial(summary) ? (
        <WaitingScene school={false} />
      ) : (
        <CardFirst accountId={accountId} summary={summary} {...ready} />
      ),
  });
}

interface StepFrameProps {
  readonly flow: Flow;
  readonly accountId: string;
  /** Whether the student changed something the notebook doesn't hold yet. */
  readonly answered: boolean;
  readonly step: "name" | "choices";
  /** Left out where the step's content says it itself. */
  readonly title: string | undefined;
  readonly lead?: string | undefined;
  readonly problem: ReactNode;
  readonly action: ReactNode;
  readonly children: ReactNode;
}

/** A step of the choices: a scene of the way in for the first start, and else a page of the app. */
function StepFrame({
  flow,
  accountId,
  answered,
  step,
  title,
  lead,
  problem,
  action,
  children,
}: StepFrameProps) {
  const drop = useAtomSet(draftOf(flow, accountId));
  const saving = useRunning(savingOf(flow, accountId));
  const removing = useRunning(OnboardingState.removePast(accountId));

  const problems = (
    <>
      <Unkept flow={flow} accountId={accountId} />
      {problem}
    </>
  );

  return flow.kind === "start" ? (
    <Scene
      step={step}
      title={title}
      lead={lead}
      problem={problems}
      action={action}
      corner={<SignOutButton link />}
    >
      <SceneBody>{children}</SceneBody>
    </Scene>
  ) : (
    <StepPage
      title={title ?? newTerm}
      back={flow.back}
      lead={lead}
      leave={
        !answered
          ? undefined
          : {
              label: "Verwerfen",
              onPress: () => {
                // What the student pressed for is on its way.
                if (saving() || removing()) return;

                drop(OnboardingState.emptyDraft);
                flow.leave();
              },
            }
      }
      problem={problems}
      action={action}
    >
      {children}
    </StepPage>
  );
}

/** Where the steps keep what the student answered. */
const draftOf = (flow: Flow, accountId: string) => {
  switch (flow.kind) {
    case "start":
      return OnboardingState.draft(accountId);
    case "edit":
      return OnboardingState.editDraft(accountId);
    case "ahead":
      return OnboardingState.aheadDraft(accountId);
    case "past":
      return OnboardingState.pastDraft({ accountId, termId: flow.termId });
  }
};

/** Said while the school's first rows are on their way to this device. */
export const fetchesSchool =
  "Dein Studienbuch holt die Daten deiner Schule. Dafür braucht es einmal Internet.";

/** A long wait of the first start, on the way. */
function WaitingScene({ school }: { readonly school: boolean }) {
  return (
    <Scene
      title="Einen Moment …"
      lead={school ? fetchesSchool : undefined}
      corner={<SignOutButton link />}
    />
  );
}

// A wait shows only the backdrop this long. Most waits end sooner, so the step arrives as the first
// card. Long enough for this device's own database, short enough not to look stuck.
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
 * The first start, an edit from Profil, which leaves for Profil once it is saved, the next Halbjahr's
 * courses, or those of an ended term from Noten (`courseHistory.record`), which asks only for Jahrgang
 * and courses.
 */
export type Flow =
  | { readonly kind: "start" }
  /** Each of its two steps is a page of its own, and `next` opens the second. */
  | ({ readonly kind: "edit"; readonly next: () => void } & Route)
  /** The Halbjahr the slip on the Übersicht asks about, with the course step alone. */
  | ({ readonly kind: "ahead" } & Route)
  | ({
      readonly kind: "past";
      readonly termId: string;
      /** The term's name, such as "1. Halbjahr 2025/26". */
      readonly name: string;
      /** Its courses come from the history, so "Halbjahr entfernen" shows. */
      readonly removable: boolean;
    } & Route);

/** Steps on a route of their own, which the student can leave while a save runs. */
interface Route {
  /** Where the way back leads when nothing lies behind the page, as after a reload. */
  readonly back: Href;
  /** Leaves all the steps, once their answers are saved or dropped. */
  readonly leave: () => void;
  /** `useIsOpen` of the route. */
  readonly isOpen: () => boolean;
  /** What the steps start from where that isn't what the notebook holds. */
  readonly begins?: Partial<OnboardingState.Draft>;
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

/** One step of them. */
interface StepProps extends StepsProps {
  /** Whether the student changed something the notebook doesn't hold yet. */
  readonly answered: boolean;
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
    <Choices flow={firstStart} {...props} />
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
export function Choices(steps: StepsProps) {
  const answered = OnboardingState.isAnswered(steps.draft);
  const { flow, snapshot, start } = steps;

  const draft =
    flow.kind === "start" || answered ? steps.draft : { ...steps.draft, ...flow.begins };

  const props = { ...steps, draft, answered };
  const answers = answersOf(snapshot, draft);
  const canChoose = Option.isSome(answers.term) && answers.levels.length > 0;
  const cover = useOpeningCover();

  // Worked out each time, so neither a restart nor a draft can lead to a step with nothing on it.
  const unasked =
    props.flow.kind === "start" && canChoose
      ? Option.flatMap(answers.term, (term) =>
          Option.flatMap(answers.gradeLevel, (level) => Onboarding.unasked(term, level)),
        )
      : Option.none();

  // The first start goes on where its draft stands. Each step of the edit is a page of its own.
  const wanted = (props.flow.kind === "start" ? draft.step : null) ?? start;

  // Without a grade level, as at a school year's first term, the course step has nothing to show.
  // A past term asks for its Jahrgang on the course step, and the next Halbjahr keeps this one's.
  const step =
    props.flow.kind === "past" || props.flow.kind === "ahead"
      ? "courses"
      : canChoose &&
          Option.isSome(answers.gradeLevel) &&
          Option.isNone(unasked) &&
          wanted === "courses"
        ? "courses"
        : "who";

  return step === "who" || cover.opened ? (
    <WhoStep {...props} canChoose={canChoose} unasked={unasked} cover={cover} />
  ) : (
    <CoursesStep {...props} />
  );
}

/** Says when the device can't keep the answers. The steps still show them, but a reload loses them. */
function Unkept({ flow, accountId }: Pick<StepsProps, "flow" | "accountId">) {
  return Option.match(useAtomValue(draftOf(flow, accountId).unkept), {
    onNone: () => null,
    onSome: (reason) => <ProblemBox>{RefusalText.sentence({ _tag: reason })}</ProblemBox>,
  });
}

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
    displayName: OnboardingState.nameOf(draft, snapshot),
    adult: draft.adult ?? snapshot.profile.adult ?? false,
    gradeLevel,
    classId,
    chosen: (choices: Onboarding.TermChoices, chooser: CourseOffering.Chooser) =>
      draft.chosen === null
        ? Onboarding.startingChoice(choices, chooser)
        : Onboarding.tiles(choices, chooser, new Set(draft.chosen.map((id) => Course.Id.make(id)))),
  };
};

function WhoStep(
  props: StepProps & {
    readonly canChoose: boolean;
    /** The courses of a school that leaves nothing to choose. This is the last step then. */
    readonly unasked: ReturnType<typeof Onboarding.unasked>;
    readonly cover: ReturnType<typeof useOpeningCover>;
  },
) {
  const { flow, accountId, snapshot, draft, canChoose, unasked, cover } = props;
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(draftOf(flow, accountId));
  const last = !canChoose || Option.isSome(unasked);

  const finish = useFinish(
    props,
    Option.flatMap(unasked, ({ choice }) => choice),
    Option.match(unasked, { onNone: () => [], onSome: ({ subjects }) => stickersOf(subjects) }),
  );

  const ready =
    Option.isSome(answers.displayName) && (!canChoose || Option.isSome(answers.gradeLevel));

  const questions = (
    <WhoQuestions
      {...props}
      answers={answers}
      // As the cover opens, the answers are given. Until "Weiter" the step stays, also where the draft
      // names the next one and another Jahrgang has something to choose there.
      save={(next) => (cover.opened ? undefined : save({ ...next, step: "who" }))}
    />
  );

  const start = flow.kind === "start";

  return (
    <StepFrame
      flow={flow}
      accountId={accountId}
      answered={props.answered}
      step="name"
      // The first start's notebook says it on its label.
      title={start && !answers.change ? undefined : whoHeading(flow, answers.change)}
      problem={last ? finish.problem : null}
      action={
        <Button
          large
          label={last ? "Fertig" : "Weiter"}
          block
          disabled={!ready}
          busy={last ? finish.busy : cover.opened}
          onPress={() => {
            Keyboard.dismiss();

            if (last) {
              finish.press();

              return;
            }

            if (flow.kind === "edit") {
              flow.next();

              return;
            }

            save({ ...draft, step: "courses" });
            cover.open();
          }}
        />
      }
    >
      {start ? (
        <NotebookCover opened={cover.opened}>{questions}</NotebookCover>
      ) : (
        <Sheet>
          <View style={[styles.inset, styles.laid]}>{questions}</View>
        </Sheet>
      )}
    </StepFrame>
  );
}

/**
 * The notebook's cover opens over the next step, which the draft holds already, so leaving meanwhile
 * loses nothing. With reduced motion the step is there at once.
 */
export function useOpeningCover() {
  const [opened, setOpened] = useState(false);
  const still = useReducedMotion();

  useEffect(() => {
    if (!opened) return;

    const timer = setTimeout(() => setOpened(false), opens);

    return () => clearTimeout(timer);
  }, [opened]);

  return { opened, open: () => setOpened(!still) };
}

/** Turns the dial to a Jahrgang, with the class and courses given for it (`Onboarding.turned`). */
export function useTurning() {
  const given = useRef<ReadonlyMap<number, Onboarding.LevelAnswers>>(new Map());

  return (from: Option.Option<number>, now: Onboarding.LevelAnswers, to: number) => {
    const next = Onboarding.turned(given.current, from, now, to);

    given.current = next.given;

    return next.answers;
  };
}

/** Name, Jahrgang and age, on the notebook's label or on a sheet. */
function WhoQuestions({
  flow,
  draft,
  canChoose,
  answers,
  save,
}: StepsProps & {
  readonly canChoose: boolean;
  readonly answers: ReturnType<typeof answersOf>;
  readonly save: (next: OnboardingState.Draft) => void;
}) {
  return (
    <>
      {flow.kind !== "start" ? null : answers.change ? <Belongs /> : <BelongsHeading />}
      <Field
        line
        label="Wie soll die App dich nennen?"
        hint="Ein Spitzname geht auch. Den Namen kennen nur deine Geräte."
        value={answers.name}
        onChangeText={(name) => save({ ...draft, name })}
        autoComplete="nickname"
        textContentType="nickname"
        autoCorrect={false}
        maxLength={80}
        returnKeyType="next"
        onSubmitEditing={() => Keyboard.dismiss()}
      />
      {canChoose ? <LevelDial draft={draft} answers={answers} save={save} /> : null}
      <PillChoice
        label="Bist du volljährig?"
        options={adultAnswers}
        value={Option.some(answers.adult)}
        // The pills tell the chosen one again as well, which is no answer to ask about at sign-out.
        onChange={(adult) => {
          if (adult !== answers.adult) save({ ...draft, adult });
        }}
      />
    </>
  );
}

/** The Jahrgang's dial. Turned back, it brings the answers given for a Jahrgang along. */
function LevelDial({
  draft,
  answers,
  save,
}: Pick<StepsProps, "draft"> & {
  readonly answers: ReturnType<typeof answersOf>;
  readonly save: (next: OnboardingState.Draft) => void;
}) {
  const haptic = useHaptics();
  const turn = useTurning();

  return (
    <View>
      <Text variant="subhead" weight="medium" style={styles.label}>
        Jahrgang
      </Text>
      <Dial
        label="Jahrgang"
        values={answers.levels}
        value={Option.getOrNull(answers.gradeLevel)}
        rest={answers.levels[Math.floor(answers.levels.length / 2)] ?? 0}
        spoken={(level) => `Jahrgang ${String(level)}`}
        onTick={() => haptic("tick")}
        onChange={(each) => {
          const level = answers.levels.find((known) => known === each);

          // The dial also says each number it only passes.
          if (level !== undefined && !Option.contains(answers.gradeLevel, level)) {
            const { classId, chosen } = turn(answers.gradeLevel, draft, level);
            save({ ...draft, gradeLevel: level, classId, chosen });
          }
        }}
      />
    </View>
  );
}

/** The label's first line. */
function Belongs() {
  return (
    <Text variant="headline" weight="black" maxFontSizeMultiplier={2}>
      Dieses Studienbuch gehört
    </Text>
  );
}

/** Where the scene has no title, the label's first line is the step's heading and takes the focus. */
function BelongsHeading() {
  const focus = useFocusOnMount();

  return (
    <View ref={focus} accessible accessibilityRole="header" tabIndex={-1}>
      <Belongs />
    </View>
  );
}

const newTerm = "Neues Halbjahr";

const whoHeading = (flow: Flow, change: boolean) => {
  if (flow.kind === "edit") return "Profil bearbeiten";

  return change ? newTerm : "Willkommen!";
};

const coursesHeading = (flow: Flow, change: boolean, classes: boolean) => {
  if (flow.kind === "past") return `Kurse im ${flow.name}`;

  if (change || flow.kind === "ahead") return newTerm;

  if (flow.kind === "start") return "Deine Fächer";

  return classes ? "Klassen und Kurse" : "Kurse";
};

/** What the course step asks for, and at a term's change where its answers come from. */
const coursesLead = (
  flow: Flow,
  {
    change,
    classes,
    offers,
    rest,
  }: {
    readonly change: boolean;
    readonly classes: boolean;
    /** There is a subject to take or leave. */
    readonly offers: boolean;
    /** The school has a timetable, with subjects in it that nobody has to choose. */
    readonly rest: boolean;
  },
) => {
  if (flow.kind === "past") return "Welche Kurse hattest du damals?";

  if (!change) {
    if (!classes) {
      return [
        ...(offers ? ["Tipp an, was du hast."] : []),
        ...(rest ? ["Der Rest steht schon im Plan."] : []),
      ].join(" ");
    }

    return "Bitte wähle deine Klasse und die Wahlpflichtkurse aus, die du belegst.";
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

/** What is on offer before the Jahrgang is known. */
const nothing = SubjectChoice.of([]);

function CoursesStep(props: StepProps) {
  const { flow, accountId, snapshot, draft } = props;
  const answers = answersOf(snapshot, draft);
  const save = useAtomSet(draftOf(flow, accountId));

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
          subjects: SubjectChoice.of(Onboarding.electiveGroups(term, chooser)),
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

      const rest = Option.exists(
        level,
        ({ chooser }) => Onboarding.planSubjects(term, chooser, new Set()).length > 0,
      );

      const offered = Option.filter(
        level,
        ({ subjects }) => subjects.own.length + subjects.groups.length > 0,
      );

      const leftOut = Option.match(level, { onNone: () => [], onSome: (each) => each.leftOut });

      // All of it on one sheet, which a step without a question has no use for.
      const asks = asksForLevel || asksForClass || Option.isSome(offered) || leftOut.length > 0;

      const choices = !asks ? null : (
        <Sheet>
          {asksForLevel ? (
            <View style={styles.inset}>
              <LevelDial draft={draft} answers={answers} save={save} />
            </View>
          ) : null}
          {Option.match(level, {
            onNone: () => null,
            onSome: ({ classes, chooser, chosen, subjects }) => (
              <>
                {asksForClass ? (
                  <View style={styles.inset}>
                    <PillChoice
                      label="Klasse"
                      options={classes.map((each) => ({ value: each.id, label: each.name }))}
                      value={Option.fromNullishOr(chooser.classId)}
                      onChange={(id: string) => {
                        if (id !== chooser.classId) save({ ...draft, classId: id, chosen: null });
                      }}
                    />
                  </View>
                ) : null}
                <SubjectStickers
                  // Another Jahrgang or Klasse has other courses, so nothing stays open.
                  key={`${String(chooser.gradeLevel)} ${chooser.classId ?? ""}`}
                  choices={subjects}
                  chosen={chosen}
                  missing={new Set(leftOut.map((each) => each.examSubject))}
                  onChange={(next) => save({ ...draft, chosen: [...next] })}
                />
              </>
            ),
          })}
          {leftOut.length === 0 ? null : (
            <View style={[styles.inset, styles.laid]}>
              <LeftOutNotes
                leftOut={leftOut}
                finish={flow.kind === "past" ? "Speichern" : "Fertig"}
              />
            </View>
          )}
        </Sheet>
      );

      // What the button waits for, in the order it stands on the page.
      const progress = Option.match(level, {
        onNone: () =>
          SubjectChoice.progress(nothing, new Set(), { before: ["Jahrgang"], rest: false }),
        onSome: ({ chooser, subjects, chosen }) =>
          SubjectChoice.progress(subjects, chosen, {
            before: Onboarding.classAnswered(term, chooser) ? [] : ["Klasse"],
            rest,
            instead: flow.kind === "ahead" ? Onboarding.instead(snapshot.asked) : [],
          }),
      });

      const ready = progress.waitsFor === undefined && Option.exists(level, (each) => each.ready);

      const lead = coursesLead(flow, {
        change: answers.change,
        classes: asksForClass,
        offers: Option.isSome(offered),
        rest: rest && term.published,
      });

      return flow.kind === "past" ? (
        <StepFrame
          flow={flow}
          accountId={accountId}
          answered={props.answered}
          step="choices"
          title={coursesHeading(flow, answers.change, asksForClass)}
          lead={lead}
          problem={null}
          action={
            <SavePast
              accountId={accountId}
              notebook={snapshot.id}
              termId={flow.termId}
              saved={flow.leave}
              isOpen={flow.isOpen}
              disabled={!ready}
              progress={progress}
              choice={choice}
            />
          }
        >
          {choices}
          {flow.removable ? (
            <RemovePast
              accountId={accountId}
              notebook={snapshot.id}
              termId={term.id}
              removed={flow.leave}
              isOpen={flow.isOpen}
            />
          ) : null}
        </StepFrame>
      ) : (
        <FinishFrame
          {...props}
          title={coursesHeading(flow, answers.change, asksForClass)}
          lead={lead}
          disabled={!ready}
          progress={progress}
          choice={choice}
          onBack={() => save({ ...draft, step: "who" })}
          stickers={Option.match(level, {
            onNone: () => [],
            onSome: ({ chooser, chosen }) =>
              stickersOf(Onboarding.planSubjects(term, chooser, chosen)),
          })}
        >
          {choices}
        </FinishFrame>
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
  termId,
  saved,
  isOpen,
  disabled,
  progress,
  choice,
}: {
  readonly accountId: string;
  readonly notebook: Notebook.Id;
  readonly termId: string;
  readonly saved: () => void;
  readonly isOpen: () => boolean;
  readonly disabled: boolean;
  readonly progress: SubjectChoice.Progress;
  readonly choice: Option.Option<Omit<typeof CourseHistory.record.args.Type, "notebook">>;
}) {
  const [result, record] = useAtom(OnboardingState.record(accountId), { mode: "promiseExit" });

  const press = async () => {
    const exit = await record({
      termId,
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
      <Progress beside={progress.beside}>
        <Button
          large
          label="Speichern"
          note={progress.waitsFor}
          block
          disabled={disabled}
          busy={result.waiting}
          onPress={() => {
            void press();
          }}
        />
      </Progress>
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

/** What a step asks, on one sheet of paper, on the green or on the canvas. */
function Sheet({ children }: { readonly children: ReactNode }) {
  const { color } = Theme.useTheme();

  return <Paper style={[styles.sheet, { backgroundColor: color.paper }]}>{children}</Paper>;
}

/** The stickers of the plan's subjects for the end of the first start, as many as fit round the backpack. */
const stickersOf = (subjects: ReturnType<typeof Onboarding.planSubjects>) => {
  // Two subjects can share one, as Politik and Wirtschaft do.
  const arts = subjects.flatMap((subject) => {
    const { art } = SubjectMark.ofSubject(subject);

    return art === undefined ? [] : [SubjectArt.drawings[art]];
  });

  return [...new Set(arts)].slice(0, around);
};

/** The course step of all but a past term, whose button saves the answers. */
function FinishFrame({
  title,
  lead,
  disabled,
  progress,
  choice,
  stickers,
  onBack,
  children,
  ...props
}: StepProps & {
  readonly title: string;
  readonly lead: string;
  readonly disabled: boolean;
  readonly progress: SubjectChoice.Progress;
  readonly choice: Choice;
  readonly stickers: ReadonlyArray<string>;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  const finish = useFinish(props, choice, stickers);
  const start = props.flow.kind === "start";

  return (
    <StepFrame
      flow={props.flow}
      accountId={props.accountId}
      answered={props.answered}
      step="choices"
      title={title}
      lead={lead}
      problem={finish.problem}
      action={
        <Progress beside={progress.beside}>
          <Button
            large
            label="Fertig"
            note={progress.waitsFor}
            block
            disabled={disabled}
            busy={finish.busy}
            onPress={finish.press}
          />
        </Progress>
      }
    >
      {children}
      {start ? (
        <View style={styles.center}>
          <SkyLink label="Zurück" onPress={onBack} />
        </View>
      ) : null}
    </StepFrame>
  );
}

/** The course choice if it changed. Without a term today there is none. */
type Choice = Option.Option<Omit<typeof Enrollment.set.args.Type, "notebook">>;

const finishOf = {
  start: OnboardingState.finish,
  edit: OnboardingState.edit,
  ahead: OnboardingState.answer,
  // Noten's step saves with `SavePast` instead.
  past: OnboardingState.edit,
};

/** What the step's button runs. */
const savingOf = (flow: Flow, accountId: string) =>
  flow.kind === "past" ? OnboardingState.record(accountId) : finishOf[flow.kind](accountId);

/** Saves the answers, and says why it couldn't. A first start that is through shows its end. */
export function useFinish(
  { flow, accountId, snapshot, draft }: StepsProps,
  choice: Choice,
  stickers: ReadonlyArray<string> = [],
) {
  const answers = answersOf(snapshot, draft);
  const [ending, setEnding] = useEnding(accountId);

  const [result, finish] = useAtom(finishOf[flow.kind](accountId), { mode: "promiseExit" });

  // A new term's courses are no first start, so nothing ends there. One whose courses the server
  // refused before the student saw the end still has its own.
  const ends =
    flow.kind === "start" && (snapshot.profile.displayName === undefined || Option.isSome(ending));

  const press = async (displayName: NotebookProfile.DisplayName) => {
    if (ends) setEnding(Option.some({ name: displayName, arts: stickers }));

    const exit = await finish({
      notebook: snapshot.id,
      profile: Onboarding.profileChange(snapshot.profile, displayName, answers.adult),
      choice: Option.map(choice, (each) => ({ ...each, notebook: snapshot.id })),
      refused: snapshot.refused,
      open: flow.kind === "start" ? () => true : flow.isOpen,
    });

    if (ends && Exit.isFailure(exit)) setEnding(Option.none());

    // The first start's gate moves on by itself once it reads the answers.
    if (flow.kind !== "start" && Exit.isSuccess(exit) && flow.isOpen()) flow.leave();
  };

  return {
    busy: result.waiting,
    press: () =>
      Option.map(answers.displayName, (displayName) => {
        void press(displayName);
      }),
    // Both steps show a refused choice, since the first one can finish alone.
    problem: (
      <>
        {Option.match(snapshot.refused, {
          onNone: () => null,
          onSome: (refused) => <ProblemBox>{RefusalText.sentence(refused.reason)}</ProblemBox>,
        })}
        {Option.match(AsyncResult.error(result), {
          onNone: () => null,
          onSome: (error) => <ProblemBox>{RefusalText.sentence(error)}</ProblemBox>,
        })}
      </>
    ),
  };
}

const styles = StyleSheet.create({
  center: { alignItems: "center" },
  // The stickers' outer columns reach nearly to its edges, and everything else is set in.
  sheet: { gap: Tokens.space.lg, paddingHorizontal: Tokens.space.sm },
  inset: { paddingHorizontal: Tokens.space.md },
  laid: { gap: Tokens.space.md },
  label: { fontSize: 14, lineHeight: 20 },
});
