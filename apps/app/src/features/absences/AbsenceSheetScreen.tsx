import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, DateText, Term } from "@stu/core";
import { AbsenceForm } from "@stu/domain-ui/absence/AbsenceForm";
import type { Pickable } from "@stu/domain-ui/calendar/Pickable";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceClosed } from "./AbsenceClosed.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

const heading = "Fehlzeit eintragen";

/**
 * The sheet that notes an absence in one term, the `halbjahr` it was opened on: its days, the
 * courses that had lessons on them and the reason. It starts on today, or on a past term's last
 * weekday. What the student picks stays in the term's draft until it is saved or "Abbrechen" drops
 * it, so a sheet closed by mistake opens again as it was.
 */
export function AbsenceSheetScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSheet accountId={accountId} />,
  });
}

// One sheet stays mounted while its contents change, so the web's fade-in and focus trap run once.
function AccountSheet({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const reset = useAtomSet(AbsencesState.save(accountId));
  const running = useRunning(AbsencesState.save(accountId));

  // The sheet ends on the list, also when it was opened by its address.
  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);
    Navigate.back(router, AbsencesRoutes.list);
  };

  return (
    <Sheet label={heading} onClose={close}>
      <SheetContent accountId={accountId} close={close} />
    </Sheet>
  );
}

function SheetContent({
  accountId,
  close,
}: {
  readonly accountId: string;
  readonly close: () => void;
}) {
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const status = useAtomValue(AbsencesState.screen(accountId));

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  const books = Option.match(reading, { onNone: () => [], onSome: AbsenceBook.terms });
  const term = Option.flatMap(status, ({ today }) => Term.shown(books, today, halbjahr));
  const lessons = AbsencesState.useLessons(accountId, books);

  const closeButton = <Button small kind="secondary" label="Schließen" onPress={close} />;

  if (Option.exists(status, (current) => current.locked)) {
    return <Notice {...locked("Deine Fehlzeiten")} action={closeButton} />;
  }

  // Until the notebook and its lessons are read, a way out only: an empty sheet would trap the
  // focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading) || Option.isNone(lessons)) {
    return closeButton;
  }

  if (Option.isNone(term)) {
    return (
      <Notice
        title="Noch keine Kurse"
        text="Sobald du deine Kurse gewählt hast, kannst du hier Fehlzeiten eintragen."
        action={closeButton}
      />
    );
  }

  const reach = AbsenceInput.reach(term.value, lessons.value.days);

  // The list offers the sheet only for a term it can take a day of; an address can name another.
  if (reach._tag !== "Open") {
    return (
      <Notice
        title={AbsenceClosed.title[reach._tag]}
        text={AbsenceClosed.text[reach._tag]}
        action={closeButton}
      />
    );
  }

  return (
    <TermForm
      accountId={accountId}
      term={term.value}
      days={reach.days}
      plan={lessons.value.plan}
      reading={reading.value}
      today={status.value.today}
      close={close}
    />
  );
}

/** The form for a term the sheet can take a day of, with the term's draft. */
function TermForm({
  accountId,
  term,
  days,
  plan,
  reading,
  today,
  close,
}: {
  readonly accountId: string;
  readonly term: AbsenceBook.TermAbsences;
  readonly days: Pickable.Days;
  readonly plan: AbsencesState.Lessons["plan"];
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
  readonly close: () => void;
}) {
  const navigation = useNavigation();
  const [draft, setDraft] = useAtom(AbsencesState.draft({ accountId, termId: term.id }));
  const saved = useAtomValue(AbsencesState.save(accountId));
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(AbsencesState.draft({ accountId, termId: term.id }).unkept);
  const save = useAtomSet(AbsencesState.save(accountId), { mode: "promiseExit" });
  const running = useRunning(AbsencesState.save(accountId));
  const discard = useAtomSet(AbsencesState.discard(accountId), { mode: "promise" });

  if (!AsyncResult.isSuccess(draft)) {
    return <Button small kind="secondary" label="Schließen" onPress={close} />;
  }

  const touched = draft.value;
  const values = AbsenceInput.values(touched, today, days);
  // The day shown is kept with the first edit, so a draft reopened another day keeps its day.
  const edited = { start: values.start, ...touched };
  const { start: oldest } = days.range;

  const courses = Option.match(plan, {
    onNone: () => [],
    onSome: (held) => AbsenceInput.offered(held, term, values, touched, reading.courses),
  });

  const valid = AbsenceInput.decode(values, days, term, courses);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(AbsencesState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
  );

  const submit = async (ready: AbsenceInput.Valid) => {
    const exit = await save({
      notebook: reading.notebook,
      id: crypto.randomUUID(),
      valid: ready,
      touched,
    });

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (Exit.isSuccess(exit) && navigation.isFocused()) close();
  };

  const skipped = touched.skipped ?? [];
  const notWritten = touched.notWritten ?? [];

  return (
    <AbsenceForm
      values={values}
      // Other days have other lessons, so every course starts picked again, as in legacy.
      onChange={(changes) =>
        setDraft(
          changes.reason === undefined
            ? { ...Struct.omit(edited, ["skipped", "notWritten"]), ...changes }
            : { ...edited, ...changes },
        )
      }
      term={term.name}
      // A draft's day outside them still shows, so the student sees what to change.
      startDays={{ ...days, kept: values.start }}
      oldest={
        CivilTime.order(oldest, term.dates.start) > 0 ? DateText.short(oldest, today) : undefined
      }
      endDays={AbsenceInput.endDays(values.start, days)}
      today={today}
      courses={courses}
      onPick={(id, picked) =>
        setDraft({
          ...edited,
          skipped: picked ? skipped.filter((each) => each !== id) : [...skipped, id],
        })
      }
      onPickExam={(id, picked) =>
        setDraft({
          ...edited,
          notWritten: picked ? notWritten.filter((each) => each !== id) : [...notWritten, id],
        })
      }
      canSave={Option.isSome(valid)}
      problem={Option.getOrUndefined(problem)}
      // A second press while the first save runs would note the absence twice. Not `canSave`:
      // a disabled button loses the focus.
      onSave={() => {
        if (!running()) Option.map(valid, (ready) => void submit(ready));
      }}
      onCancel={() => void discard(term.id).then(close)}
    />
  );
}
