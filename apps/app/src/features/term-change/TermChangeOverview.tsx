import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { Enrollment } from "@stu/core";
import { RefusalCard } from "@stu/domain-ui/refusal/RefusalCard";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { TermSlip } from "@stu/domain-ui/term/TermSlip";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import { useIsFocused, useRouter } from "expo-router";

import { useHaptics } from "../../infra/haptics/useHaptics.ts";
import { useIsOpen } from "../../ui/useIsOpen.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { RefusalsState } from "../refusals/RefusalsState.ts";
import { TermChangeRoutes } from "./TermChangeRoutes.ts";
import { TermChangeSlip } from "./TermChangeSlip.ts";
import { useSeenSlip } from "./useSeenSlip.ts";

/**
 * The slip about the new Halbjahr on the Übersicht, until it is answered. Where a course has to be
 * chosen it is yellow paper, unless something more urgent on the page is, as `white` says. A refused
 * change of an answer has its card here too.
 */
export function TermChangeOverview({
  accountId,
  white,
}: {
  readonly accountId: string;
  readonly white: boolean;
}) {
  const router = useRouter();
  const isOpen = useIsOpen();
  const haptic = useHaptics();
  const reading = useAtomValue(OnboardingState.reading(accountId));
  const startSteps = useAtomSet(OnboardingState.aheadDraft(accountId));
  const [result, answer] = useAtom(OnboardingState.answer(accountId));
  const dismiss = useAtomSet(RefusalsState.dismiss(accountId));
  const isFocused = useIsFocused();

  const snapshot = Option.flatMap(AsyncResult.value(reading), (now) =>
    now._tag === "Ready" ? Option.some(now.snapshot) : Option.none(),
  );

  const asked = Option.flatMap(snapshot, (now) =>
    Option.map(now.asked, (each) => ({ notebook: now.id, each })),
  );

  useSeenSlip(accountId, Option.getOrUndefined(snapshot));

  // Where a slip asks, the refusal stands on it instead of in a card.
  const refused = Option.flatMap(snapshot, ({ refusedAhead }) => refusedAhead);

  return Option.match(
    Option.flatMap(asked, ({ notebook, each }) =>
      Option.map(TermChangeSlip.of(each), (slip) => ({ notebook, each, slip })),
    ),
    {
      onNone: () =>
        Option.match(refused, {
          onNone: () => null,
          onSome: (each) => (
            <RefusalCard
              change="Kurse im neuen Halbjahr"
              reason={each.reason}
              onDismiss={() => dismiss([each])}
              announce={isFocused}
            />
          ),
        }),
      onSome: ({ notebook, each, slip }) => {
        const save = (row: Enrollment.Row) => {
          haptic("success");
          answer({
            notebook,
            profile: Option.none(),
            choice: Option.some({ notebook, ...row }),
            refused,
            open: isOpen,
          });
        };

        const problem = AsyncResult.error(result).pipe(
          Option.orElse(() => Option.map(refused, ({ reason }) => reason)),
          Option.map(RefusalText.sentence),
        );

        return (
          <TermSlip
            subjects={slip.subjects}
            said={slip.said}
            more={slip.more}
            groups={slip.groups}
            yellow={slip.chooses && !white}
            busy={result.waiting}
            problem={Option.getOrUndefined(problem)}
            onSame={Option.getOrUndefined(Option.map(slip.same, (row) => () => save(row)))}
            onPick={(id) => save(slip.withGroup(id))}
            onChange={() => {
              // Without the missing courses, which the old choice still holds.
              startSteps({
                ...OnboardingState.emptyDraft,
                termId: each.term.id,
                chosen: each.change.row.courseIds,
              });
              router.push(TermChangeRoutes.courses(each.term.id));
            }}
          />
        );
      },
    },
  );
}
