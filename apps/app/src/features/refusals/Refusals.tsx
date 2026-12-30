import { useAtom, useAtomSet } from "@effect/atom-react";
import { RefusalCard } from "@stu/domain-ui/refusal/RefusalCard";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";

import { RefusalsState } from "./RefusalsState.ts";
import { RefusedEntries } from "./RefusedEntries.ts";

/** What an area's cards say of its refused changes, and offer. */
export interface Area extends RefusedEntries.Words {
  /** The photo the change brought, drawn. */
  readonly picture?: (rejected: Outbox.Rejected) => ReactNode;
  /** Whether a retry can work. */
  readonly canRetry: (rejected: Outbox.Rejected) => boolean;
  /** Whether it waits until the student decided about a newer version of its entry. */
  readonly waits?: (rejected: Outbox.Rejected) => boolean;
  /** A refusal that a retry which works leaves nothing to try for (`RefusalsState.retry`). */
  readonly settles?: (rejected: Outbox.Rejected) => RefusalsState.Key | undefined;
}

/**
 * An area's refused changes as cards, on its screens. Each stays until the student tries again or
 * lets it go (sync.md, "Refusals stay visible"), together with what hangs on it.
 */
export function Refusals({
  accountId,
  refusals,
  area,
}: {
  readonly accountId: string;
  readonly refusals: ReadonlyArray<Outbox.Rejected>;
  readonly area: Area;
}) {
  return RefusedEntries.groups(refusals).map((group) => (
    <Refusal
      key={RefusalsState.cardOf(group.rejected)}
      accountId={accountId}
      group={group}
      area={area}
    />
  ));
}

const isRetryFailed = Schema.is(RefusalsState.RetryFailed);

/** One card. A retry refused again shows that refusal's reason. */
function Refusal({
  accountId,
  group: { rejected, hanging },
  area,
}: {
  readonly accountId: string;
  readonly group: RefusedEntries.Group;
  readonly area: Area;
}) {
  const card = RefusalsState.cardOf(rejected);
  const offers = RefusedEntries.offers(rejected, area);
  const [tried, retry] = useAtom(RefusalsState.retry({ accountId, card }));
  const dismiss = useAtomSet(RefusalsState.dismiss(accountId));
  // A screen stays mounted under a pushed one, and both show these cards.
  const focused = useIsFocused();

  // Gone while a retry runs, so one refused again shows and reads anew.
  const failed = AsyncResult.error(tried).pipe(
    Option.filter(() => !tried.waiting),
    Option.filter(isRetryFailed),
  );

  return (
    <RefusalCard
      change={area.change(rejected)}
      reason={Option.match(failed, {
        onNone: () => rejected.reason,
        onSome: (again) => ({ _tag: again.reason }),
      })}
      retryFailed={Option.isSome(failed)}
      entryIsBack={Option.isNone(failed) && RefusedEntries.isBack(rejected, area.holds)}
      kept={area.kept(rejected)}
      picture={area.picture?.(rejected)}
      hanging={hanging.map((each) => ({
        change: area.change(each, rejected),
        kept: area.kept(each),
        picture: area.picture?.(each),
      }))}
      onRetry={
        offers.retry
          ? () => retry({ refused: rejected, hanging, settles: area.settles?.(rejected) })
          : undefined
      }
      onDismiss={offers.dismiss ? () => dismiss([...hanging, rejected]) : undefined}
      announce={focused}
    />
  );
}
