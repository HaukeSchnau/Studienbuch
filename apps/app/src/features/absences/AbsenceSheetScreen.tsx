import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime } from "@stu/core";
import { AbsenceForm } from "@stu/domain-ui/absence/AbsenceForm";
import { DateText } from "@stu/domain-ui/calendar/DateText";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { useNavigation, useRouter } from "expo-router";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { KeysState } from "../keys/KeysState.ts";
import { TimetableState } from "../timetable/TimetableState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

const heading = "Fehlzeit eintragen";

/**
 * The sheet that notes an absence: its days, the courses that had lessons on them and the reason.
 * What the student picks stays in a draft until it is saved or "Abbrechen" drops it, so a sheet
 * closed by mistake opens again as it was.
 */
export function AbsenceSheetScreen() {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSheet accountId={accountId} />,
  });
}

function AccountSheet({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const navigation = useNavigation();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const [draft, setDraft] = useAtom(AbsencesState.draft(accountId));
  const [saved, reset] = useAtom(AbsencesState.save(accountId));
  const save = useAtomSet(AbsencesState.save(accountId), { mode: "promiseExit" });
  const discard = useAtomSet(AbsencesState.discard(accountId), { mode: "promise" });

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  const books = Option.match(reading, { onNone: () => [], onSome: AbsenceBook.terms });

  // The lessons of every term with a course choice, which the device holds for a few weeks back.
  const from = books[0] === undefined ? "" : CivilTime.format(books[0].dates.start);
  const timetable = useAtomValue(TimetableState.reading(accountId)(from));

  // The sheet ends on the list, also when it was opened by its address.
  const close = () => {
    reset(Atom.Reset);
    Navigate.back(router, AbsencesRoutes.list);
  };

  const closeButton = <Button small kind="secondary" label="Schließen" onPress={close} />;

  if (Option.exists(status, (current) => current.locked)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice {...locked("Deine Fehlzeiten")} action={closeButton} />
      </Sheet>
    );
  }

  const plan = timetable.pipe(AsyncResult.value, Option.flatten);

  // Until the notebook and its lessons are read, a way out only: an empty sheet would trap the
  // focus on nothing.
  if (
    Option.isNone(status) ||
    Option.isNone(reading) ||
    !AsyncResult.isSuccess(draft) ||
    !AsyncResult.isSuccess(timetable)
  ) {
    return (
      <Sheet label={heading} onClose={close}>
        {closeButton}
      </Sheet>
    );
  }

  const { today } = status.value;

  const days = AbsenceInput.startDays(
    books,
    Option.match(plan, {
      onNone: () => ({ lessons: [], coveredUntil: undefined }),
      onSome: (held) => held.plan,
    }),
  );

  if (Option.isNone(days)) {
    return (
      <Sheet label={heading} onClose={close}>
        {books[0] === undefined ? (
          <Notice
            title="Noch keine Kurse"
            text="Sobald du deine Kurse gewählt hast, kannst du hier Fehlzeiten eintragen."
            action={closeButton}
          />
        ) : (
          <Notice
            title="Noch kein Stundenplan"
            text="Sobald dein Gerät deine Stunden kennt, kannst du hier Fehlzeiten eintragen."
            action={closeButton}
          />
        )}
      </Sheet>
    );
  }

  const touched = draft.value;
  const values = AbsenceInput.values(touched, today, books, days.value);
  // The day shown is kept with the first edit, so a draft reopened another day keeps its day.
  const edited = { start: values.start, ...touched };
  const { start: oldest } = days.value.range;
  const term = AbsenceInput.termOf(books, values);

  const courses = Option.match(Option.all({ term, held: plan }), {
    onNone: () => [],
    onSome: ({ term: each, held }) =>
      AbsenceInput.offered(held.plan, each, values, touched, reading.value.courses),
  });

  const valid = AbsenceInput.decode(values, days.value, term, courses);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(AbsencesState.Unsaved)),
    Option.map((unsaved) => RefusalText.sentence({ _tag: unsaved.reason })),
  );

  const submit = async (ready: AbsenceInput.Valid) => {
    const exit = await save({
      notebook: reading.value.notebook,
      id: crypto.randomUUID(),
      valid: ready,
      touched,
    });

    // A save that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (Exit.isSuccess(exit) && navigation.isFocused()) close();
  };

  const skipped = touched.skipped ?? [];

  return (
    <Sheet label={heading} onClose={close}>
      <AbsenceForm
        values={values}
        // Other days have other lessons, so every course starts picked again, as in legacy.
        onChange={(changes) =>
          setDraft(
            changes.reason === undefined
              ? { ...Struct.omit(edited, ["skipped"]), ...changes }
              : { ...edited, ...changes },
          )
        }
        term={Option.getOrUndefined(Option.map(term, (each) => each.name))}
        // A draft's day outside them still shows, so the student sees what to change.
        startDays={{ ...days.value, kept: values.start }}
        oldest={
          books[0] !== undefined && CivilTime.order(oldest, books[0].dates.start) > 0
            ? DateText.short(oldest, today)
            : undefined
        }
        endDays={AbsenceInput.endDays(values.start, term, days.value)}
        today={today}
        courses={courses}
        onPick={(id, picked) =>
          setDraft({
            ...edited,
            skipped: picked ? skipped.filter((each) => each !== id) : [...skipped, id],
          })
        }
        canSave={Option.isSome(valid)}
        problem={Option.getOrUndefined(problem)}
        // A second press while the first save runs would note the absence twice. Not `canSave`:
        // a disabled button loses the focus.
        onSave={() => {
          if (!saved.waiting) Option.map(valid, (ready) => void submit(ready));
        }}
        onCancel={() => void discard().then(close)}
      />
    </Sheet>
  );
}
