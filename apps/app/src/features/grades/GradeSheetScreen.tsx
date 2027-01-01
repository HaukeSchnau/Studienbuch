import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, Term } from "@stu/core";
import { GradeForm } from "@stu/domain-ui/grade/GradeForm";
import type { Graded } from "@stu/domain-ui/grade/GradeOverview";
import { SameDayChoice } from "@stu/domain-ui/grade/SameDayChoice";
import { useGradeForm } from "@stu/domain-ui/grade/useGradeForm";
import { FormProblem } from "@stu/domain-ui/refusal/FormProblem";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import { Tokens } from "@stu/ui/Tokens";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useClearRefusal } from "../../ui/useClearRefusal.ts";
import { useHeld } from "../../ui/useHeld.ts";
import { useKept } from "../../ui/useKept.ts";
import { useRoomToPin } from "../../ui/useRoomToPin.ts";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useEntered } from "../../ui/useEntered.ts";
import { useFirst } from "../../ui/useFirst.ts";
import { useWhen } from "../../ui/useWhen.ts";
import { locked } from "../../ui/Notice.tsx";
import { SheetNotice } from "../../ui/SheetNotice.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeInput } from "./GradeInput.ts";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * The sheet that enters a grade of a course in a term, and with an id the same sheet filled in to
 * correct or delete it. Without a course, the student picks one in the sheet. What they pick stays in a
 * draft until it is saved or "Abbrechen" drops it, so a sheet closed by mistake opens again as it was.
 */
export function GradeSheetScreen() {
  const { courseId, id, halbjahr } = useLocalSearchParams<{
    courseId?: string;
    id?: string;
    halbjahr?: string;
  }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => (
      <AccountSheet accountId={accountId} courseId={courseId} id={id} termId={halbjahr} />
    ),
  });
}

function AccountSheet({
  accountId,
  courseId,
  id,
  termId,
}: {
  readonly accountId: string;
  readonly courseId: string | undefined;
  readonly id: string | undefined;
  readonly termId: string | undefined;
}) {
  const router = useRouter();
  const status = useAtomValue(GradesState.screen(accountId));
  const reset = useAtomSet(GradesState.save(accountId));
  const running = useRunning(GradesState.save(accountId));
  const resetRemoved = useAtomSet(GradesState.remove(accountId));
  const removing = useRunning(GradesState.remove(accountId));
  const discard = useAtomSet(GradesState.discard(accountId));

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  const stored = Option.flatMap(reading, (value) =>
    Option.fromNullishOr(value.grades.find((each) => each.id === id)),
  );

  const sheetTerm = Option.match(stored, { onNone: () => termId, onSome: (each) => each.termId });

  const opened = useKept(
    Option.flatMap(status, ({ today }) =>
      Option.flatMap(reading, (held) => open(held, today, { courseId, id, termId: sheetTerm })),
    ),
  );

  // The Halbjahr the sheet shows, which an address may leave out or name wrongly.
  const shownTerm = Option.getOrUndefined(opened.value)?.term.id ?? termId ?? "";
  const key = GradeInput.draftKey(id, courseId, shownTerm);
  const [draft, setDraft] = useAtom(GradesState.draft({ accountId, key }));

  const loose = useAtomValue(
    GradesState.draft({ accountId, key: GradeInput.draftKey(undefined, undefined, shownTerm) }),
  );

  // Gone, as when another device deleted it. Its edit draft would never be read again.
  const gone = id !== undefined && Option.isSome(reading) && Option.isNone(stored);

  useWhen(gone, () => discard(key));

  const [adopted, adopt] = useAtom(GradesState.adopt(accountId));

  const begun = Option.filter(AsyncResult.value(loose), (held) => !GradeInput.isEmpty(held));
  const own = Option.flatMap(opened.value, () => AsyncResult.value(draft));

  // Only as the sheet opens: its own draft empties as it is entered or dropped, and the sheet that then
  // closes would take what was begun.
  const takes = useFirst(Option.map(own, GradeInput.isEmpty));

  // What was begun before a course was picked has no sheet of its own once the Halbjahr has a grade.
  const heir =
    id !== undefined || courseId === undefined
      ? Option.none()
      : Option.flatMap(begun, (held) =>
          Option.flatMap(opened.value, ({ term }) => GradeInput.heir(held, term.courses, courseId)),
        ).pipe(Option.filter((to) => to !== courseId || Option.contains(takes, true)));

  // What goes to another course happens beside this one's form, which stays as it is.
  const adopts = Option.exists(heir, (to) => to === courseId);

  useWhen(Option.isSome(heir), () =>
    Option.map(heir, (to) => adopt({ courseId: to, termId: shownTerm })),
  );

  // The sheet ends on the page it came from, or by its address on the course's.
  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);

    if (!removing()) resetRemoved(Atom.Reset);
    Navigate.back(
      router,
      // The term of a grade this sheet just deleted is only in what it kept.
      courseId === undefined
        ? GradesRoutes.tab
        : GradesRoutes.course(courseId, sheetTerm ?? Option.getOrUndefined(opened.value)?.term.id),
    );
  };

  const heading = id === undefined ? "Note eintragen" : "Note bearbeiten";

  const wayOut = (content: ReactNode) => (
    <Sheet
      label={heading}
      onClose={close}
      footer={<Button block large label="Schließen" onPress={close} />}
    >
      {content}
    </Sheet>
  );

  if (Option.exists(status, (current) => current.locked)) {
    return wayOut(<SheetNotice {...locked("Deine Noten")} />);
  }

  // Nothing for the moment until the draft is read, so the sheet opens at its full height.
  if (
    Option.isSome(reading) &&
    (AsyncResult.isInitial(draft) ||
      AsyncResult.isInitial(loose) ||
      // On a full device the form shows what it holds, and why that isn't kept.
      (adopts && Option.exists(own, GradeInput.isEmpty) && !AsyncResult.isFailure(adopted)))
  ) {
    return null;
  }

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading) || !AsyncResult.isSuccess(draft)) {
    return wayOut(null);
  }

  if (Option.isSome(opened.value)) {
    return (
      <Entry
        {...opened.value.value}
        accountId={accountId}
        draftKey={key}
        label={heading}
        today={status.value.today}
        draft={draft.value}
        setDraft={setDraft}
        opened={opened}
        onClosed={close}
      />
    );
  }

  return wayOut(
    gone ? (
      <SheetNotice
        title="Diese Note gibt es nicht mehr"
        text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
      />
    ) : (
      <SheetNotice
        title="Hier lässt sich keine Note eintragen"
        text="Der Kurs ist in diesem Halbjahr nicht in deiner Kurswahl, oder das Halbjahr hat keine Noten."
      />
    ),
  );
}

/** What the form needs of the notebook. */
interface Opened {
  readonly notebook: GradesState.Reading["notebook"];
  readonly term: Gradebook.TermBook;
  /** None where the student picks one in the sheet. */
  readonly course: Gradebook.CourseBook | undefined;
  readonly scale: Graded;
  /** The grade to correct, or none for a new one. */
  readonly current: Gradebook.Stored | undefined;
}

/**
 * The course in its term, and with an `id` the grade to correct. None for a grade that is gone, and
 * for a new one where the course isn't in the term's choice or the term has no grades.
 */
const open = (
  reading: GradesState.Reading,
  today: CivilTime.PlainDate,
  {
    courseId,
    id,
    termId,
  }: {
    readonly courseId: string | undefined;
    readonly id: string | undefined;
    readonly termId: string | undefined;
  },
): Option.Option<Opened> =>
  Option.gen(function* () {
    const term = yield* Term.shown(Gradebook.terms(reading, today), today, termId);
    const course = term.courses.find((each) => each.id === courseId);
    const current = course?.entries.find((each) => each.id === id);

    // A dropped course's grades stay editable.
    if (
      courseId !== undefined &&
      (id === undefined ? course?.chosen !== true : current === undefined)
    ) {
      return yield* Option.none();
    }

    // A grade on another scale than the term's is corrected on its own.
    const scale = yield* Option.orElse(Option.fromNullishOr(current?.otherScale), () =>
      Gradebook.scale(term),
    );

    return { notebook: reading.notebook, term, course, scale, current };
  });

/** The sheet's form, once the notebook, the course and the scale are there. */
function Entry({
  notebook,
  term,
  course: openedFor,
  scale,
  current,
  accountId,
  draftKey,
  label,
  today,
  draft,
  setDraft,
  opened,
  onClosed,
}: Opened & {
  readonly accountId: string;
  readonly draftKey: string;
  readonly label: string;
  readonly today: CivilTime.PlainDate;
  readonly draft: GradeInput.Draft;
  readonly setDraft: (draft: GradeInput.Draft) => void;
  /** Kept while this sheet deletes its own grade. */
  readonly opened: Pick<ReturnType<typeof useKept>, "keep" | "release">;
  readonly onClosed: () => void;
}) {
  const isOpen = useIsOpen();
  const haptic = useHaptics();
  const saved = useAtomValue(GradesState.save(accountId));
  const clearSaved = useClearRefusal(GradesState.save(accountId));
  const saving = useRunning(GradesState.save(accountId));
  const removing = useRunning(GradesState.remove(accountId));
  // One write at a time, or a save could bring back what is being deleted.
  const busy = () => saving() || removing();
  const save = useAtomSet(GradesState.save(accountId), { mode: "promiseExit" });
  const discard = useAtomSet(GradesState.discard(accountId));
  const [removed, remove] = useAtom(GradesState.remove(accountId), { mode: "promiseExit" });
  const clearRemoved = useClearRefusal(GradesState.remove(accountId));
  const confirm = useConfirm(true);
  const { touched, closing, done, send, close } = useEntered(draft);
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(GradesState.draft({ accountId, key: draftKey }).unkept);
  const isNew = current === undefined;
  const picks = openedFor === undefined;

  // From `touched`, which a closing sheet still holds.
  const course = openedFor ?? GradeInput.picked(touched, term.courses);

  const texts = GradeInput.texts(current);
  const days = Gradebook.days(term, today, current?.date);

  const values = GradeInput.values(current, touched, {
    scale,
    days,
    firstDay: Gradebook.firstDay(term, today),
    end: term.lastSchoolDay,
  });

  // A correction keeps the day's other grades anyway, so only a new grade asks.
  const sameDay = useHeld(isNew ? GradeInput.sameDay(values, course?.entries ?? []) : []);
  const replacing = GradeInput.isReplacing(touched, sameDay.value);
  // Several grades with their topics make a tall sentence, which would cover the dial. One topic of
  // up to 80 letters makes three or four lines.
  const topic = sameDay.value[0]?.note ?? "";
  const foot = sameDay.value.length > 1 ? "Tall" : topic.length > 80 ? "Long" : "Short";
  const pinned = useRoomToPin(foot);

  // Gone while a save or delete runs, so one that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.orElse(() => AsyncResult.error(removed)),
    Option.filter(() => !saved.waiting && !removed.waiting),
    Option.filter(Schema.is(GradesState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
  );

  const change = (next: GradeInput.Draft) => {
    if (done) return;

    clearSaved();
    clearRemoved();
    setDraft(next);
  };

  const submit = async (courseId: string, valid: GradeInput.Valid) => {
    send(touched);
    sameDay.hold();

    const exit = await save({
      open: isOpen,
      draft: draftKey,
      save: isNew
        ? GradesState.Save.Create({
            notebook,
            id: crypto.randomUUID(),
            courseId,
            termId: term.id,
            valid,
            scale,
            replaces: replacing ? sameDay.value : [],
            touched,
          })
        : GradesState.Save.Update({ notebook, id: current.id, valid, current, touched }),
    });

    if (!Exit.isSuccess(exit)) {
      sameDay.release();
      send(undefined);

      return;
    }

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!isOpen()) return;

    if (exit.value._tag !== "Filed") haptic("success");

    GradesState.Saved.$match(exit.value, {
      Done: close,
      Filed: close,
      // What was picked after the press stays here, over the saved grade.
      Kept: () => send(undefined),
    });
  };

  const { form, missing, press } = useGradeForm({
    hasCourse: course !== undefined,
    values,
    scale,
    onFeel: haptic,
    // A second press while the first save runs would save the grade again under a new id. The button
    // stays enabled: a disabled one loses the focus.
    onSave: () => {
      if (!busy() && !done && course !== undefined) {
        Option.map(
          GradeInput.decode(values, scale, days),
          (valid) => void submit(course.id, valid),
        );
      }
    },
  });

  const askToDelete = async (seen: Gradebook.Stored) => {
    if ((await confirm.ask(deleteQuestion)) !== "proceed" || busy() || done) return;

    // Until it has gone, the sheet shows the grade as it is now, with what was touched over it.
    send(touched);
    opened.keep();

    const exit = await remove({ notebook, seen, open: isOpen });

    if (!Exit.isSuccess(exit)) {
      opened.release();
      send(undefined);
    } else if (isOpen()) close();
  };

  const drop = () => {
    haptic("light");
    send(touched);
    discard(draftKey);
    close();
  };

  const said = Option.getOrElse(problem, () => missing);

  const question =
    sameDay.value.length === 0 || values.date === null ? null : (
      <SameDayChoice
        scale={scale}
        date={values.date}
        year={term.year}
        grades={sameDay.value}
        replacing={replacing}
        onChange={(replace) => {
          if (busy() || done) return;

          haptic("tick");
          change({
            ...touched,
            replacing: replace ? sameDay.value.map(({ id, note }) => ({ id, note })) : [],
          });
        }}
      />
    );

  return (
    <Sheet
      label={label}
      heading={{
        heading: isNew && openedFor !== undefined ? `Note in ${openedFor.subject}` : label,
        about: CivilTime.contains(term.dates, today) ? undefined : term.name,
        leave: !isNew
          ? { label: "Abbrechen", onPress: drop }
          : Object.keys(touched).length > 0
            ? { label: "Verwerfen", onPress: drop }
            : undefined,
      }}
      onClose={onClosed}
      closing={closing}
      footer={
        <View style={styles.foot}>
          {pinned ? question : null}
          {said === undefined ? null : <FormProblem problem={said} />}
          <Button block large label={isNew ? "Eintragen" : "Speichern"} onPress={press} />
        </View>
      }
    >
      <GradeForm
        courses={
          picks
            ? {
                choices: term.courses.filter(({ chosen }) => chosen),
                chosen: course?.id ?? null,
                onChoose: (id) => {
                  haptic("tick");
                  change(GradeInput.pick(touched, id));
                },
              }
            : undefined
        }
        scale={scale}
        values={values}
        onChange={(changes) => {
          // The dial ticks by itself.
          if (!done && changes.note === undefined && changes.value === undefined) haptic("tick");

          const next = GradeInput.change(touched, changes, values, current);

          change(changes.value === undefined ? next : { ...next, scale });
        }}
        newer={DraftBase.newer(touched, texts).note}
        onTake={() => change(DraftBase.take(touched, "note"))}
        onKeep={() => change(DraftBase.keep(touched, "note", texts))}
        onTick={() => haptic("tick")}
        days={days}
        today={today}
        form={form}
        onDelete={isNew ? undefined : () => void askToDelete(current)}
      >
        {pinned ? null : question}
      </GradeForm>
      {confirm.dialog}
    </Sheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: Tokens.space.md } });

// It names no grade: the phones' system alert, which the app can't close, would otherwise keep it
// on screen after the notebook locks.
const deleteQuestion: Question = {
  title: "Note löschen?",
  paragraphs: ["Sie verschwindet auf allen deinen Geräten und zählt nicht mehr im Schnitt."],
  proceed: "Löschen",
};
