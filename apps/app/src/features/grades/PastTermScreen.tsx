import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";

import { StepPage } from "../../ui/StepPage.tsx";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Choices } from "../onboarding/OnboardingScreen.tsx";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { GradesRoutes } from "./GradesRoutes.ts";

/**
 * "Kurse eintragen" and "Kurse ändern" from Noten: the first start's Jahrgang and course steps for
 * an ended Halbjahr without a Kurswahl, as a page above Noten, then back to Noten on that Halbjahr.
 * "Speichern" writes on this device first, so it needs no connection. Noten opens them with the
 * Jahrgang they start from.
 */
export function PastTermScreen() {
  const { halbjahr, jahrgang } = useLocalSearchParams<{
    halbjahr?: string;
    jahrgang?: string;
  }>();

  return Option.match(Option.all([KeysState.useAccountId(), Option.fromNullishOr(halbjahr)]), {
    onNone: () => <Redirect href={GradesRoutes.tab} />,
    onSome: ([accountId, termId]) => (
      <Past accountId={accountId} termId={termId} gradeLevel={Number(jahrgang) || null} />
    ),
  });
}

function Past({
  accountId,
  termId,
  gradeLevel,
}: {
  readonly accountId: string;
  readonly termId: string;
  readonly gradeLevel: number | null;
}) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const reading = useAtomValue(OnboardingState.steps({ accountId, termId }));
  const draft = useAtomValue(OnboardingState.pastDraft({ accountId, termId }));
  const back = GradesRoutes.term(termId);
  const snapshot = Option.flatten(AsyncResult.value(reading));

  if (!AsyncResult.isSuccess(draft) || AsyncResult.isInitial(reading)) {
    return <StepPage title="Einen Moment …" back={back} />;
  }

  return Option.match(
    Option.flatMap(snapshot, (each) => Option.map(each.term, (term) => ({ each, term }))),
    {
      onNone: () => <Redirect href={back} />,
      onSome: ({ each, term }) => (
        <Choices
          flow={{
            kind: "past",
            termId,
            begins: { gradeLevel },
            back,
            name: term.name,
            removable: Option.isSome(term.enrollment),
            leave: () => router.dismissTo(back),
            isOpen,
          }}
          accountId={accountId}
          snapshot={each}
          start="courses"
          draft={OnboardingState.draftFor(draft.value, each)}
        />
      ),
    },
  );
}
