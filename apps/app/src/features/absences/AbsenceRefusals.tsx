import { useAtomSet } from "@effect/atom-react";
import type { CivilTime } from "@stu/core";
import { RefusalCard } from "@stu/domain-ui/refusal/RefusalCard";
import { useIsFocused } from "expo-router";

import { AbsenceRefused } from "./AbsenceRefused.ts";
import { AbsencesState } from "./AbsencesState.ts";

/**
 * The absence changes the server or this device refused, as cards on the Übersicht and the
 * Fehlzeiten page. Each stays until the student tries again or lets it go (sync.md, "Refusals stay
 * visible"). A refusal at the press shows in the sheet that made it.
 */
export function AbsenceRefusals({
  accountId,
  reading,
  today,
}: {
  readonly accountId: string;
  readonly reading: AbsencesState.Reading;
  readonly today: CivilTime.PlainDate;
}) {
  const redo = useAtomSet(AbsencesState.redo(accountId));
  const dismiss = useAtomSet(AbsencesState.dismiss(accountId));
  // Übersicht stays mounted under the pushed Fehlzeiten page, and both show these cards.
  const focused = useIsFocused();

  return reading.refusals.map((rejected) => (
    <RefusalCard
      key={`${rejected.clientId} ${String(rejected.mutationId)}`}
      change={AbsenceRefused.change(rejected, reading, today)}
      reason={rejected.reason}
      onRetry={() => redo(rejected)}
      onDismiss={() => dismiss(rejected)}
      announce={focused}
    />
  ));
}
