import { useAtomSet } from "@effect/atom-react";
import { RefusalCard } from "@stu/domain-ui/refusal/RefusalCard";
import { useIsFocused } from "expo-router";

import { GradeRefused } from "./GradeRefused.ts";
import { GradesState } from "./GradesState.ts";

/**
 * The grade changes the server refused, as cards on every Noten screen. Each stays until the
 * student tries again or lets it go (sync.md, "Refusals stay visible"). The device's own refusals
 * show in the sheet that made them.
 */
export function GradeRefusals({
  accountId,
  reading,
}: {
  readonly accountId: string;
  readonly reading: GradesState.Reading;
}) {
  const redo = useAtomSet(GradesState.redo(accountId));
  const dismiss = useAtomSet(GradesState.dismiss(accountId));
  // Noten stays mounted under a pushed course, and both show these cards.
  const focused = useIsFocused();

  return reading.refusals.map((rejected) => (
    <RefusalCard
      key={`${rejected.clientId} ${String(rejected.mutationId)}`}
      change={GradeRefused.change(rejected, reading)}
      reason={rejected.reason}
      onRetry={() => redo(rejected)}
      onDismiss={() => dismiss(rejected)}
      announce={focused}
    />
  ));
}
