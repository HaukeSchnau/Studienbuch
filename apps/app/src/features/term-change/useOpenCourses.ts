import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";

import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { TermChangeRoutes } from "./TermChangeRoutes.ts";

/**
 * Opens a new Halbjahr's course step, from "Ändern" on the slip and from the line under its days. It
 * starts from what the slip says goes on, or once the slip is quiet from the last courses.
 */
export const useOpenCourses = (accountId: string) => {
  const router = useRouter();
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const start = useAtomSet(OnboardingState.aheadDraft(accountId));

  return (termId: string) => {
    start({
      ...OnboardingState.emptyDraft,
      termId,
      // Without the missing courses, which the last choice still holds.
      chosen: Option.match(Onboarding.askedAbout(reading, termId), {
        onNone: () => null,
        onSome: ({ change }) => change.row.courseIds,
      }),
    });
    router.push(TermChangeRoutes.courses(termId));
  };
};
