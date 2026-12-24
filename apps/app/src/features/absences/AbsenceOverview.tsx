import { useAtomValue } from "@effect/atom-react";
import { Term } from "@stu/core";
import { AbsenceSummary } from "@stu/domain-ui/absence/AbsenceSummary";
import * as Option from "effect/Option";
import { useRouter } from "expo-router";

import { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceRefusals } from "./AbsenceRefusals.tsx";
import { AbsencesRoutes } from "./AbsencesRoutes.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * The Übersicht's Fehlzeiten card for the term that holds today, with the refused absence changes
 * above it, which wait there until the student picks what happens to them.
 */
export function AbsenceOverview({ accountId }: { readonly accountId: string }) {
  const router = useRouter();
  const status = useAtomValue(AbsencesState.screen(accountId));

  return Option.match(
    Option.flatMap(status, (current) =>
      Option.map(current.reading, (reading) => ({ ...current, reading })),
    ),
    {
      onNone: () => null,
      onSome: ({ today, readable, locked, reading }) =>
        readable || locked ? (
          <>
            <AbsenceRefusals accountId={accountId} reading={reading} today={today} />
            <AbsenceSummary
              counted={
                readable
                  ? Option.match(Term.shown(AbsenceBook.terms(reading), today, undefined), {
                      onNone: () => ({ absences: 0, days: 0, lessons: 0, open: 0 }),
                      onSome: (term) => term.counted,
                    })
                  : undefined
              }
              any={reading.absences.length > 0}
              onAdd={readable ? () => router.push(AbsencesRoutes.add()) : undefined}
              onAll={() => router.push(AbsencesRoutes.list)}
            />
          </>
        ) : null,
    },
  );
}
