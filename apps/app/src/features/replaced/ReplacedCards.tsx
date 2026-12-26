import { useAtom, useAtomSet } from "@effect/atom-react";
import { ReplacedCard } from "@stu/domain-ui/replaced/ReplacedCard";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { useIsFocused } from "expo-router";
import type { ReactNode } from "react";

import { ReplacedState } from "./ReplacedState.ts";
import type { Versions } from "./Versions.ts";

/**
 * The versions of an area's entries that this device replaced unseen, as cards beside its refused
 * changes. Never on the page a parent or teacher signs on: the student hands the device over there.
 */
export function ReplacedCards({
  accountId,
  cards,
  pictures,
}: {
  readonly accountId: string;
  readonly cards: ReadonlyArray<Versions.Shown>;
  /** Draws a version's photos, in the area that has some. */
  readonly pictures?: (photos: NonNullable<ReplacedVersion["photos"]>) => ReactNode;
}) {
  return cards.map((shown) => (
    <Version
      key={ReplacedState.cardOf(shown.versions)}
      accountId={accountId}
      shown={shown}
      pictures={pictures?.(shown.card.photos ?? [])}
    />
  ));
}

const isNotTaken = Schema.is(ReplacedState.NotTaken);

function Version({
  accountId,
  shown: { versions, card },
  pictures,
}: {
  readonly accountId: string;
  readonly shown: Versions.Shown;
  readonly pictures: ReactNode;
}) {
  const [tried, take] = useAtom(
    ReplacedState.take({ accountId, card: ReplacedState.cardOf(versions) }),
  );

  const leave = useAtomSet(ReplacedState.leave(accountId));
  // A screen stays mounted under a pushed one, and both show these cards.
  const focused = useIsFocused();

  const failed = AsyncResult.error(tried).pipe(
    Option.filter(() => !tried.waiting),
    Option.filter(isNotTaken),
    Option.map(({ reason }) => ({ _tag: reason })),
  );

  return (
    <ReplacedCard
      version={card}
      pictures={pictures}
      failed={Option.getOrUndefined(failed)}
      onTake={() => take(versions)}
      onLeave={() => leave(versions)}
      announce={focused}
    />
  );
}
