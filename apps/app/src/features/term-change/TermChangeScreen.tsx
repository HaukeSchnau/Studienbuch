import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { Redirect, useLocalSearchParams, useRouter } from "expo-router";

import { Navigate } from "../../ui/navigation/Navigate.ts";
import { StepPage } from "../../ui/StepPage.tsx";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Choices } from "../onboarding/OnboardingScreen.tsx";
import { OnboardingState } from "../onboarding/OnboardingState.ts";

/**
 * The course step for the new Halbjahr as a page: "Ändern" on the slip opens it, and Profil's row once
 * the courses are chosen, until the Halbjahr begins. It stays open when the app or another device saves
 * meanwhile, so what the student has picked isn't lost.
 */
export function TermChangeScreen() {
  const { halbjahr } = useLocalSearchParams<{ halbjahr?: string }>();

  return Option.match(Option.all([KeysState.useAccountId(), Option.fromNullishOr(halbjahr)]), {
    onNone: () => <Redirect href="/" />,
    onSome: ([accountId, termId]) => <Courses accountId={accountId} termId={termId} />,
  });
}

function Courses({ accountId, termId }: { readonly accountId: string; readonly termId: string }) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const steps = useAtomValue(OnboardingState.steps({ accountId, termId }));
  const draft = useAtomValue(OnboardingState.aheadDraft(accountId));

  if (!AsyncResult.isSuccess(draft) || AsyncResult.isInitial(steps)) {
    return <StepPage title="Neues Halbjahr" back="/" />;
  }

  const snapshot = Option.flatten(AsyncResult.value(steps));

  if (Option.isNone(snapshot)) return <Redirect href="/" />;

  // The subjects to name beside the button, while the slip still asks about them.
  const asked = AsyncResult.value(reading).pipe(
    Option.flatMap((now) => (now._tag === "Ready" ? now.snapshot.asked : Option.none())),
    Option.filter(({ term }) => term.id === termId),
  );

  return (
    <Choices
      flow={{ kind: "ahead", saved: () => Navigate.back(router, "/"), isOpen }}
      accountId={accountId}
      snapshot={{ ...snapshot.value, asked }}
      start="courses"
      draft={OnboardingState.draftFor(draft.value, snapshot.value)}
    />
  );
}
