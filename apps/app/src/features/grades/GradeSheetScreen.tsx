import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { Term } from "@stu/core";
import { GradeForm } from "@stu/domain-ui/grade/GradeForm";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";

import { Kept } from "../../infra/runtime/Kept.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { DraftBase } from "../../ui/DraftBase.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { type Question, useConfirm } from "../../ui/useConfirm.tsx";
import { useDropWhenGone } from "../../ui/useDropWhenGone.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { GradeInput } from "./GradeInput.ts";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

/**
 * The sheet that enters a grade of a course in a term, and with an id the same sheet filled in to
 * correct or delete it. What the student picks stays in a draft until it is saved or "Abbrechen"
 * drops it, so a sheet closed by mistake opens again as it was.
 */
export function GradeSheetScreen() {
  const { courseId, id, halbjahr } = useLocalSearchParams<{
    courseId: string;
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
  readonly courseId: string;
  readonly id: string | undefined;
  readonly termId: string | undefined;
}) {
  const router = useRouter();
  const navigation = useNavigation();
  const key = GradeInput.draftKey(id, courseId, termId ?? "");
  const status = useAtomValue(GradesState.screen(accountId));
  const [draft, setDraft] = useAtom(GradesState.draft({ accountId, key }));
  const [saved, reset] = useAtom(GradesState.save(accountId));
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(Kept.unkept);
  const running = useRunning(GradesState.save(accountId));
  const save = useAtomSet(GradesState.save(accountId), { mode: "promiseExit" });
  const discard = useAtomSet(GradesState.discard(accountId), { mode: "promise" });
  const [removed, remove] = useAtom(GradesState.remove(accountId), { mode: "promiseExit" });
  const confirm = useConfirm(Option.exists(status, (current) => current.readable));

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  const stored = Option.flatMap(reading, (value) =>
    Option.fromNullishOr(value.grades.find((each) => each.id === id)),
  );

  // Gone, as when another device deleted it. Its edit draft would never be read again.
  const gone = id !== undefined && Option.isSome(reading) && Option.isNone(stored);

  useDropWhenGone(gone, () => void discard(key));

  const sheetTerm = Option.match(stored, { onNone: () => termId, onSome: (each) => each.termId });

  // The sheet ends on the course's page, also when it was opened by its address.
  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);
    Navigate.back(router, GradesRoutes.course(courseId, sheetTerm));
  };

  const heading = id === undefined ? "Note eintragen" : "Note bearbeiten";

  if (Option.exists(status, (current) => current.locked)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice {...locked("Deine Noten")} action={<Close onPress={close} />} />
      </Sheet>
    );
  }

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading) || !AsyncResult.isSuccess(draft)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Close onPress={close} />
      </Sheet>
    );
  }

  if (gone) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice
          title="Diese Note gibt es nicht mehr"
          text="Vielleicht wurde sie auf einem anderen Gerät gelöscht."
          action={<Close onPress={close} />}
        />
      </Sheet>
    );
  }

  const { today } = status.value;
  const term = Term.shown(Gradebook.terms(reading.value), today, sheetTerm);

  const course = Option.flatMap(term, (each) =>
    Option.fromNullishOr(each.courses.find((one) => one.id === courseId)),
  );

  // A grade on another scale than the term's is corrected on its own.
  const scale = Option.firstSomeOf([
    Option.flatMapNullishOr(
      course,
      (each) => each.entries.find((one) => one.id === id)?.otherScale,
    ),
    Option.flatMap(term, Gradebook.scale),
  ]);

  // A new grade needs the course in the term's choice; a dropped course's grades stay editable.
  const enterable = Option.exists(course, (each) => id !== undefined || each.chosen);

  if (Option.isNone(term) || Option.isNone(course) || Option.isNone(scale) || !enterable) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice
          title="Hier lässt sich keine Note eintragen"
          text="Der Kurs ist in diesem Halbjahr nicht in deiner Kurswahl, oder das Halbjahr hat keine Noten."
          action={<Close onPress={close} />}
        />
      </Sheet>
    );
  }

  const { notebook } = reading.value;
  const current: GradeInput.Current | undefined = Option.getOrUndefined(stored);
  const touched = draft.value;
  const texts = GradeInput.texts(current);
  const values = GradeInput.values(current, touched, Gradebook.firstDay(term.value, today));
  const days = Gradebook.days(term.value, today, current?.date);
  const valid = GradeInput.decode(values, scale.value, days);

  // Gone while a save or delete runs, so one that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.orElse(() => AsyncResult.error(removed)),
    Option.filter(() => !saved.waiting && !removed.waiting),
    Option.filter(Schema.is(GradesState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
  );

  const submit = async (ready: GradeInput.Valid) => {
    const exit = await save({
      draft: key,
      save:
        current === undefined || id === undefined
          ? GradesState.Save.Create({
              notebook,
              id: crypto.randomUUID(),
              courseId,
              termId: term.value.id,
              valid: ready,
              touched,
            })
          : GradesState.Save.Update({ notebook, id, valid: ready, current, touched }),
    });

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!Exit.isSuccess(exit) || !navigation.isFocused()) return;

    GradesState.Saved.$match(exit.value, {
      Done: close,
      // What was picked after the press stays here, over the saved grade.
      Kept: () => undefined,
    });
  };

  const askToDelete = async (gradeId: string) => {
    if ((await confirm.ask(deleteQuestion)) !== "proceed") return;

    const exit = await remove({ notebook, id: gradeId });

    if (Exit.isSuccess(exit) && navigation.isFocused()) close();
  };

  return (
    <Sheet label={heading} onClose={close}>
      <GradeForm
        heading={heading}
        about={`${course.value.subject}, ${term.value.name}`}
        scale={scale.value}
        values={values}
        onChange={(changes) => setDraft(DraftBase.touch(touched, changes, texts))}
        newer={DraftBase.newer(touched, texts)}
        onTake={(field) => setDraft(DraftBase.take(touched, field))}
        onKeep={(field) => setDraft(DraftBase.keep(touched, field, texts))}
        days={days}
        today={today}
        canSave={Option.isSome(valid)}
        problem={Option.getOrUndefined(problem)}
        // A second press while the first save runs would save the grade again under a new id. Not
        // `canSave`: a disabled button loses the focus.
        onSave={() => {
          if (!running()) Option.map(valid, (ready) => void submit(ready));
        }}
        onCancel={() => void discard(key).then(close)}
        onDelete={id === undefined ? undefined : () => void askToDelete(id)}
      />
      {confirm.dialog}
    </Sheet>
  );
}

// It names no grade: the phones' system alert, which the app can't close, would otherwise keep it
// on screen after the notebook locks.
const deleteQuestion: Question = {
  title: "Note löschen?",
  paragraphs: ["Sie verschwindet auf allen deinen Geräten und zählt nicht mehr im Schnitt."],
  proceed: "Löschen",
};

function Close({ onPress }: { readonly onPress: () => void }) {
  return <Button small kind="secondary" label="Schließen" onPress={onPress} />;
}
