import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import { NotebookKeys } from "./NotebookKeys.ts";

// Key steps as a student does them, for the tests here and in `apps/e2e`.

export * as NotebookKeysTesting from "./NotebookKeysTesting.ts";

/** "Ich habe ihn aufgeschrieben" on the card step, which shows the card the device holds. */
export const cardSaved = Effect.flatMap(
  NotebookKeys.pendingCard,
  Option.match({
    onNone: () => Effect.void,
    onSome: ({ text }) => NotebookKeys.cardSaved(text),
  }),
);
