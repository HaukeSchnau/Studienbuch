import { useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Abitur } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { ExamResultForm } from "@stu/domain-ui/grade/ExamResultForm";
import { FormProblem } from "@stu/domain-ui/refusal/FormProblem";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import { Tokens } from "@stu/ui/Tokens";
import * as BigDecimal from "effect/BigDecimal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useRouter } from "expo-router";
import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { Navigate } from "../../ui/navigation/Navigate.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useClearRefusal } from "../../ui/useClearRefusal.ts";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { locked } from "../../ui/Notice.tsx";
import { SheetNotice } from "../../ui/SheetNotice.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";
import { useExamPoints } from "./useExamPoints.ts";

const heading = "Prüfungsergebnis";

/**
 * The sheet that enters the Abitur exam result of one Prüfungsfach in Jahrgang 13, or removes it.
 * The dial turns to the points, and the button saves them.
 */
export function ExamResultSheetScreen() {
  const { subjectId } = useLocalSearchParams<{ subjectId: string }>();

  return Option.match(KeysState.useAccountId(), {
    onNone: () => null,
    onSome: (accountId) => <AccountSheet accountId={accountId} subjectId={subjectId} />,
  });
}

function AccountSheet({
  accountId,
  subjectId,
}: {
  readonly accountId: string;
  readonly subjectId: string;
}) {
  const router = useRouter();
  const status = useAtomValue(GradesState.screen(accountId));
  const reset = useAtomSet(GradesState.enterExamResult(accountId));
  const running = useRunning(GradesState.enterExamResult(accountId));

  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);
    Navigate.back(router, GradesRoutes.tab);
  };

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

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading)) return wayOut(null);

  const books = Gradebook.terms(reading.value, status.value.today);

  const exam = Option.flatMap(Gradebook.abitur(books, reading.value), (projection) =>
    Gradebook.examsWritten(books, status.value.today)
      ? Option.fromNullishOr(projection.exams.find((each) => each.subject === subjectId))
      : Option.none(),
  );

  if (Option.isNone(exam)) {
    return wayOut(
      <SheetNotice
        title="Hier lässt sich kein Prüfungsergebnis eintragen"
        text="Das Fach ist keins deiner fünf Prüfungsfächer, oder du bist noch nicht im 13. Jahrgang."
      />,
    );
  }

  const { notebook, courses } = reading.value;

  return (
    <Result
      accountId={accountId}
      notebook={notebook}
      name={Gradebook.subjectName(courses, subjectId) ?? "Prüfungsfach"}
      exam={exam.value}
      onClosed={close}
    />
  );
}

/** The sheet's form, once the exam is there. */
function Result({
  accountId,
  notebook,
  name,
  exam,
  onClosed,
}: {
  readonly accountId: string;
  readonly notebook: GradesState.Reading["notebook"];
  readonly name: string;
  readonly exam: Abitur.Exam;
  readonly onClosed: () => void;
}) {
  const isOpen = useIsOpen();
  const haptic = useHaptics();
  const action = GradesState.enterExamResult(accountId);
  const saved = useAtomValue(action);
  const clearSaved = useClearRefusal(action);
  const running = useRunning(action);
  const enter = useAtomSet(action, { mode: "promiseExit" });

  const entered = exam.estimated
    ? null
    : Option.getOrNull(Option.map(exam.points, BigDecimal.toNumberUnsafe));

  const { points, turn, shakes, shake, hold, release, closing, close, ...sheet } =
    useExamPoints(entered);

  // Gone while a save runs, so one that fails again shows and reads its problem anew.
  const problem = AsyncResult.error(saved).pipe(
    Option.filter(() => !saved.waiting),
    Option.filter(Schema.is(GradesState.Unsaved)),
    Option.map((unsaved) => RefusalText.sentence({ _tag: unsaved.reason })),
    Option.orElse(() =>
      points === null && shakes > 0 ? Option.some("Dreh noch auf deine Punkte.") : Option.none(),
    ),
  );

  const submit = async (to: number | null) => {
    // A second press while the first runs would save again.
    if (running() || closing) return;

    hold();

    const exit = await enter({ notebook, subjectId: exam.subject, points: to, open: isOpen });

    if (!Exit.isSuccess(exit)) {
      release();

      return;
    }

    // A press that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (!isOpen()) return;

    haptic("success");
    close();
  };

  return (
    <Sheet
      label={heading}
      heading={{ heading, about: `${name} (${GradeText.examSubject(exam.examSubject)})` }}
      onClose={onClosed}
      closing={closing}
      footer={
        <View style={styles.foot}>
          {Option.match(problem, {
            onNone: () => null,
            onSome: (sentence) => <FormProblem problem={sentence} />,
          })}
          <Button
            block
            large
            label={sheet.entered ? "Speichern" : "Eintragen"}
            onPress={() => {
              if (points !== null) {
                void submit(points);

                return;
              }

              haptic("firm");
              shake();
            }}
          />
        </View>
      }
    >
      <ExamResultForm
        points={points}
        onChange={(to) => {
          if (running() || closing) return;

          // What the last save was refused for may no longer hold.
          clearSaved();

          turn(to);
        }}
        onTick={() => haptic("tick")}
        busy={sheet.holds}
        entered={sheet.entered}
        estimate={Option.map(exam.points, (estimate) => `≈ ${GradeText.decimal(estimate)}`)}
        shakes={shakes}
        onRemove={() => void submit(null)}
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({ foot: { gap: Tokens.space.md } });
