import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import { ExamResultForm } from "@stu/domain-ui/grade/ExamResultForm";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Button } from "@stu/ui/Button";
import * as BigDecimal from "effect/BigDecimal";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import { useLocalSearchParams, useNavigation, useRouter } from "expo-router";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { Sheet } from "../../ui/Sheet.tsx";
import { useRunning } from "../../ui/useRunning.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Gradebook } from "./Gradebook.ts";
import { locked, Notice } from "../../ui/Notice.tsx";
import { GradesRoutes } from "./GradesRoutes.ts";
import { GradesState } from "./GradesState.ts";

const heading = "Prüfungsergebnis";

/**
 * The sheet that enters the Abitur exam result of one Prüfungsfach in Jahrgang 13, or removes it.
 * A press on the points saves at once and closes the sheet.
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
  const navigation = useNavigation();
  const status = useAtomValue(GradesState.screen(accountId));
  const [entered, reset] = useAtom(GradesState.enterExamResult(accountId));
  const running = useRunning(GradesState.enterExamResult(accountId));
  const enter = useAtomSet(GradesState.enterExamResult(accountId), { mode: "promiseExit" });

  const close = () => {
    // A refusal is cleared for the next sheet. A reset while the save runs would let a second press on
    // the closing sheet save again.
    if (!running()) reset(Atom.Reset);
    Navigate.back(router, GradesRoutes.tab);
  };

  if (Option.exists(status, (current) => current.locked)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice {...locked("Deine Noten")} action={<Close onPress={close} />} />
      </Sheet>
    );
  }

  const reading = Option.flatMap(status, (current) =>
    current.readable ? current.reading : Option.none(),
  );

  // Until the notebook is read, a way out only: an empty sheet would trap the focus on nothing.
  if (Option.isNone(status) || Option.isNone(reading)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Close onPress={close} />
      </Sheet>
    );
  }

  const books = Gradebook.terms(reading.value);

  const exam = Option.flatMap(Gradebook.abitur(books, reading.value), (projection) =>
    Gradebook.examsWritten(books, status.value.today)
      ? Option.fromNullishOr(projection.exams.find((each) => each.subject === subjectId))
      : Option.none(),
  );

  if (Option.isNone(exam)) {
    return (
      <Sheet label={heading} onClose={close}>
        <Notice
          title="Hier lässt sich kein Prüfungsergebnis eintragen"
          text="Das Fach ist keins deiner fünf Prüfungsfächer, oder du bist noch nicht im 13. Jahrgang."
          action={<Close onPress={close} />}
        />
      </Sheet>
    );
  }

  const { notebook, courses } = reading.value;
  const name = Gradebook.subjectName(courses, subjectId);

  const problem = AsyncResult.error(entered).pipe(
    Option.filter(Schema.is(GradesState.Unsaved)),
    Option.map((unsaved) => RefusalText.sentence({ _tag: unsaved.reason })),
  );

  const submit = async (points: number | null) => {
    const exit = await enter({ notebook, subjectId, points });

    // A press that ends after the sheet was swiped or clicked away mustn't navigate a second time.
    if (Exit.isSuccess(exit) && navigation.isFocused()) close();
  };

  return (
    <Sheet label={heading} onClose={close}>
      <ExamResultForm
        about={`${name ?? "Prüfungsfach"} (${GradeText.examSubject(exam.value.examSubject)})`}
        entered={
          exam.value.estimated
            ? null
            : Option.getOrNull(Option.map(exam.value.points, BigDecimal.toNumberUnsafe))
        }
        estimate={Option.map(exam.value.points, (points) => `≈ ${GradeText.decimal(points)}`)}
        problem={Option.getOrUndefined(problem)}
        // A second press while the first runs would save again.
        onPick={(points) => {
          if (!running()) void submit(points);
        }}
        onRemove={() => {
          if (!running()) void submit(null);
        }}
        onClose={close}
      />
    </Sheet>
  );
}

function Close({ onPress }: { readonly onPress: () => void }) {
  return <Button small kind="secondary" label="Schließen" onPress={onPress} />;
}
