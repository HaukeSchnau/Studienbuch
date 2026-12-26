import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { WaysInServer } from "./WaysInServer.ts";

export * as LateCard from "./LateCard.ts";

/**
 * The card whose word came too late (`NotebookKeys.PendingCard`), for its page to show the code once
 * more. Only the server knows whether a sign-in is fresh: a new password makes none for a day.
 */
export const again = Effect.gen(function* () {
  const { fresh } = yield* (yield* WaysInServer.Service).list;

  if (!fresh) return yield* NotebookKeys.Problem.make({ reason: "not-fresh" });
  const late = Option.filter(yield* NotebookKeys.pendingCard, (card) => card.late);

  // Another device confirmed or removed it meanwhile.
  if (Option.isNone(late)) return yield* NotebookKeys.Problem.make({ reason: "not-staged" });

  return {
    text: late.value.text,
    readBack: false,
    replaces: NotebookKeys.holdsCard(yield* NotebookKeys.summary),
    again: false,
  } satisfies NotebookKeys.NewCard;
});
