import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { CivilTime, DateText, Term } from "@stu/core";
import { AbsenceForm } from "@stu/domain-ui/absence/AbsenceForm";
import type { Pickable } from "@stu/domain-ui/calendar/Pickable";
import { FormProblem } from "@stu/domain-ui/refusal/FormProblem";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { useEntered } from "../../ui/useEntered.ts";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceClosed } from "./AbsenceClosed.ts";
import { AbsenceInput } from "./AbsenceInput.ts";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

const label = "Fehlzeit eintragen";

/**
 * The sheet that notes an absence in one term, the `halbjahr` it was opened on: its days, what they
 * held and a reason nobody has to give. It starts on today, or on a past term's last weekday. What
 * the student picks stays in the term's draft until it is saved or "Verwerfen" drops it, so a sheet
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
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();
  const status = useAtomValue(AbsencesState.screen(accountId));
  const held = useAtomValue(AbsencesState.reading(accountId));
  const reset = useAtomSet(AbsencesState.save(accountId));
  const running = useRunning(AbsencesState.save(accountId));

  // The sheet ends on the list, also when it was opened by its address.
  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);
    Navigate.back(router, AbsencesRoutes.list);
  };

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  const books = Option.match(reading, { onNone: () => [], onSome: AbsenceBook.terms });
  const term = Option.flatMap(status, ({ today }) => Term.shown(books, today, halbjahr));
  const lessons = AbsencesState.useLessons(accountId, books);

  const wayOut = (content: ReactNode) => (
    <Sheet
      label={label}
      onClose={close}
      footer={<Button block large label="Schließen" onPress={close} />}
    >
      {content}
    </Sheet>
  );

  if (Option.exists(status, (current) => current.locked)) {
    return wayOut(<Notice {...locked("Deine Fehlzeiten")} />);
  }

  // Nothing for the moment until all of it is read, so the sheet comes up once, at its full height.
  if (AsyncResult.isInitial(held) || (Option.isSome(reading) && Option.isNone(lessons)))
    return null;

  // A notebook that can't be read, or not yet: a way out only.
  if (Option.isNone(status) || Option.isNone(reading) || Option.isNone(lessons)) {
    return wayOut(null);
  }

  if (Option.isNone(term)) {
    return wayOut(
      <Notice
        title="Noch keine Kurse"
        text="Deine Kurse wählst du, sobald sie hier stehen. Danach trägst du hier deine Fehlzeiten ein."
      />,
    );
  }

  const reach = AbsenceInput.reach(term.value, lessons.value.days);

  // The list offers the sheet only for a term it can take a day of; an address can name another.
  if (reach._tag !== "Open") {
    return wayOut(
      <Notice title={AbsenceClosed.title[reach._tag]} text={AbsenceClosed.text[reach._tag]} />,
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
      onClosed={close}
      wayOut={wayOut}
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
  onClosed,
  wayOut,
}: {
  readonly accountId: string;
  readonly term: AbsenceBook.TermAbsences;
  readonly days: Pickable.Days;
  readonly plan: AbsencesState.Lessons["plan"];
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
  /** The sheet has gone. */
  readonly onClosed: () => void;
  /** The sheet with nothing to enter, until the draft is read. */
  readonly wayOut: (content: ReactNode) => ReactNode;
}) {
  const isOpen = useIsOpen();
  const haptic = useHaptics();
  const [draft, setDraft] = useAtom(AbsencesState.draft({ accountId, termId: term.id }));
  const saved = useAtomValue(AbsencesState.save(accountId));
  // The form still shows what was typed, but closing it would lose it.
  const unkept = useAtomValue(AbsencesState.draft({ accountId, termId: term.id }).unkept);
  const running = useRunning(AbsencesState.save(accountId));
  const save = useAtomSet(AbsencesState.save(accountId), { mode: "promiseExit" });
  const reset = useAtomSet(AbsencesState.save(accountId));
  const discard = useAtomSet(AbsencesState.discard(accountId));

  const { touched, closing, done, send, close } = useEntered<AbsenceInput.Draft>(
    AsyncResult.isSuccess(draft) ? draft.value : {},
  );

  if (!AsyncResult.isSuccess(draft)) return AsyncResult.isInitial(draft) ? null : wayOut(null);

  const values = AbsenceInput.values(touched, today, days);
  // The day shown is kept with the first edit, so a draft reopened another day keeps its day.
  const edited = { start: values.start, ...touched };
  const { start: oldest } = days.range;

  const offer = Option.match(plan, {
    onNone: () => AbsenceInput.nothing,
    onSome: (held) => AbsenceInput.offer(held, term, values, touched, reading),
  });

  const valid = AbsenceInput.decode(values, days, term, offer);

  // Gone while a save runs, so a save that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(AbsencesState.Unsaved)),
    Option.map((unsaved) => unsaved.reason),
    Option.orElse(() => unkept),
    Option.map((reason) => RefusalText.sentence({ _tag: reason })),
  );

  const submit = async (ready: AbsenceInput.Valid) => {
    send(touched);

    const exit = await save({
      notebook: reading.notebook,
      id: crypto.randomUUID(),
      valid: ready,
      touched,
      open: isOpen,
    });

    if (!Exit.isSuccess(exit)) {
      send(undefined);

      return;
    }

    // A save that ends after the sheet was swiped or clicked away mustn't close another screen.
    if (!isOpen()) return;

    haptic("success");
    close();
  };

  const drop = () => {
    haptic("light");
    send(touched);
    discard(term.id);
    close();
  };

  const change = (next: AbsenceInput.Draft) => {
    // Once sent, the sheet stays as it is: an absence has no edit that could take what comes later.
    if (done || running()) return;

    // What the last save was refused for may no longer hold.
    if (AsyncResult.isFailure(saved)) reset(Atom.Reset);
    setDraft(next);
  };

  return (
    <Sheet
      label={label}
      onClose={onClosed}
      closing={closing}
      steady
      footer={
        <>
          {Option.match(problem, {
            onNone: () => null,
            onSome: (text) => <FormProblem problem={text} />,
          })}
          <Button
            block
            large
            label="Eintragen"
            disabled={Option.isNone(valid)}
            // A second press while the first save runs would note the absence twice. Not `disabled`:
            // a disabled button loses the focus.
            onPress={() => {
              if (!running() && !done) {
                Option.map(valid, (ready) => void submit(ready));
              }
            }}
          />
        </>
      }
    >
      <AbsenceForm
        values={values}
        // Other days held other lessons, so all of them start as missed again.
        onChange={(changes) =>
          change(
            changes.reason === undefined
              ? { ...Struct.omit(edited, ["skipped", "notWritten"]), ...changes }
              : { ...edited, ...changes },
          )
        }
        term={CivilTime.contains(term.dates, today) ? undefined : term.name}
        week={AbsenceInput.weekOf(values.start)}
        // A draft's day outside them still shows, so the student sees what to change.
        startDays={{ ...days, kept: values.start }}
        endDays={AbsenceInput.endDays(values.start, days)}
        oldest={
          CivilTime.order(oldest, term.dates.start) > 0 ? DateText.short(oldest, today) : undefined
        }
        today={today}
        missable={offer.missable}
        onPick={(id, picked) => change(AbsenceInput.pick(edited, offer, id, picked))}
        exams={offer.exams}
        onPickExam={(id, picked) =>
          change({ ...edited, notWritten: AbsenceInput.toggled(edited.notWritten, id, picked) })
        }
        onDrop={Object.keys(touched).length === 0 ? undefined : drop}
        onFeel={haptic}
      />
    </Sheet>
  );
}
