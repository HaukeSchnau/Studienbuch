import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { type Href, Redirect, useRouter } from "expo-router";

import { StepPage } from "../../ui/StepPage.tsx";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { useWhen } from "../../ui/useWhen.ts";
import { KeysState } from "../keys/KeysState.ts";
import { Choices, fetchesSchool } from "../onboarding/OnboardingScreen.tsx";
import type { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";

const profile = "/profil";

const firstStep = "/profil-bearbeiten";

/**
 * "Profil und Kurse": the first start's two steps, each a page above Profil, so every way back leads
 * from the courses to the name and from there out. What was changed waits in the draft. "Fertig" writes
 * on this device first, so an edit made offline shows at once and waits in the outbox. A device that
 * can't read the name, as a locked one, has nothing to edit and goes back to Profil.
 */
export function ProfileEditScreen() {
  return <Step start="who" />;
}

/** The second page: Klasse and courses. */
export function ProfileCoursesScreen() {
  return <Step start="courses" />;
}

type Start = "who" | "courses";

function Step({ start }: { readonly start: Start }) {
  return Option.match(KeysState.useAccountId(), {
    onNone: () => <Redirect href={profile} />,
    onSome: (accountId) => <Edit accountId={accountId} start={start} />,
  });
}

function Edit({ accountId, start }: { readonly accountId: string; readonly start: Start }) {
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const draft = useAtomValue(OnboardingState.editDraft(accountId));
  const now = AsyncResult.value(reading);
  const back = start === "who" ? profile : firstStep;

  const waiting = Option.filter(now, (each) => each._tag === "Waiting");

  if (!AsyncResult.isSuccess(draft) || AsyncResult.isInitial(reading) || Option.isSome(waiting)) {
    return (
      <StepPage
        title="Einen Moment …"
        back={back}
        lead={Option.exists(waiting, (each) => each.school) ? fetchesSchool : undefined}
      />
    );
  }

  const snapshot = Option.flatMap(now, (each) =>
    each._tag === "Ready" && each.snapshot.profile.displayName !== undefined
      ? Option.some(each.snapshot)
      : Option.none(),
  );

  if (Option.isNone(snapshot)) return <Redirect href={profile} />;

  return (
    <Steps
      accountId={accountId}
      start={start}
      back={back}
      snapshot={snapshot.value}
      draft={draft.value}
    />
  );
}

function Steps({
  accountId,
  start,
  back,
  snapshot,
  draft,
}: {
  readonly accountId: string;
  readonly start: Start;
  readonly back: Href;
  readonly snapshot: Onboarding.Snapshot;
  readonly draft: OnboardingState.Draft;
}) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const answers = OnboardingState.draftFor(draft, snapshot);

  // The browser's forward button and the address lead past a name that can't be saved.
  useWhen(start === "courses" && Option.isNone(OnboardingState.nameOf(answers, snapshot)), () =>
    router.dismissTo(firstStep),
  );

  return (
    <Choices
      flow={{
        kind: "edit",
        back,
        next: () => router.push("/profil-bearbeiten/kurse"),
        leave: () => router.dismissTo(profile),
        isOpen,
      }}
      accountId={accountId}
      snapshot={snapshot}
      start={start}
      draft={answers}
    />
  );
}
