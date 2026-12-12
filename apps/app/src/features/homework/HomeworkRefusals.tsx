import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import type { CivilTime } from "@stu/core";
import { RefusalCard } from "@stu/domain-ui/refusal/RefusalCard";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useIsFocused } from "expo-router";

import { HomeworkState } from "./HomeworkState.ts";
import { Refused } from "./Refused.ts";

/**
 * The refused changes to the notebook's homework as cards, on every homework screen: those the
 * server refused, and a tick or a delete this device refused itself. Each stays until the student
 * tries again or lets it go (sync.md, "Refusals stay visible"). A card offers a retry only when it
 * can work.
 */
export function HomeworkRefusals({
  accountId,
  reading,
  readable,
  today,
}: {
  readonly accountId: string;
  readonly reading: HomeworkState.Reading;
  /** Whether the device holds the notebook's key. Without it, this device's own refusals wait. */
  readonly readable: boolean;
  readonly today: CivilTime.PlainDate;
}) {
  const held = useAtomValue(HomeworkState.localRefusals(accountId));
  const local = Option.getOrElse(AsyncResult.value(held), () => []);
  const dismissLocal = useAtomSet(HomeworkState.dismissLocal(accountId));
  const dismiss = useAtomSet(HomeworkState.dismiss(accountId));
  const titles = new Map(reading.homework.map((each) => [each.id, each.title]));
  // Übersicht stays mounted under a pushed homework screen, and both show these cards.
  const focused = useIsFocused();

  return (
    <>
      {reading.refusals.map((rejected) => {
        const card = `${rejected.clientId} ${String(rejected.mutationId)}`;

        return (
          <Card
            key={card}
            accountId={accountId}
            card={card}
            change={Refused.change(rejected, titles)}
            reason={rejected.reason}
            kept={Refused.kept(rejected, titles)}
            retry={
              Refused.canRetry(rejected, titles)
                ? HomeworkState.Retry.Rejected({ rejected })
                : undefined
            }
            onDismiss={() => dismiss(rejected)}
            announce={focused}
          />
        );
      })}
      {Refused.local(local, titles, readable).map(({ refused, change, retryable }) => {
        const card = `${refused._tag} ${refused.id}`;

        return (
          <Card
            key={card}
            accountId={accountId}
            card={card}
            change={change}
            reason={{ _tag: refused.reason }}
            retry={
              retryable
                ? HomeworkState.Retry.Local({ refused, notebook: reading.notebook, today })
                : undefined
            }
            onDismiss={() => dismissLocal(refused)}
            announce={focused}
          />
        );
      })}
    </>
  );
}

const isRetryFailed = Schema.is(HomeworkState.RetryFailed);

/** One card, which reads its own retry: a retry refused again shows that refusal's reason. */
function Card({
  accountId,
  card,
  change,
  reason,
  kept,
  retry,
  onDismiss,
  announce,
}: {
  readonly accountId: string;
  readonly card: string;
  readonly change: string;
  readonly reason: { readonly _tag: string };
  readonly kept?: string | undefined;
  /** Absent when a retry can't work. */
  readonly retry: HomeworkState.Retry | undefined;
  readonly onDismiss: () => void;
  readonly announce: boolean;
}) {
  const [tried, run] = useAtom(HomeworkState.retry({ accountId, card: card }));

  // Gone while a retry runs, so one refused again shows and reads anew.
  const failed = AsyncResult.error(tried).pipe(
    Option.filter(() => !tried.waiting),
    Option.filter(isRetryFailed),
  );

  return (
    <RefusalCard
      change={change}
      reason={Option.match(failed, {
        onNone: () => reason,
        onSome: (again) => ({ _tag: again.reason }),
      })}
      retryFailed={Option.isSome(failed)}
      kept={kept}
      onRetry={retry === undefined ? undefined : () => run(retry)}
      onDismiss={onDismiss}
      announce={announce}
    />
  );
}
