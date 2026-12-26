import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";

import type { ServerCall } from "../../infra/api/ServerCall.ts";
import { KeysState } from "./KeysState.ts";
import { NotebookKeys } from "./NotebookKeys.ts";

/** Why the notebook hasn't opened here yet, while nobody knows whether it is locked. */
const unopenedSentence: Record<ServerCall.Why | "not-stored", string> = {
  offline: "Dein Notizbuch ist hier noch nicht offen. Dafür brauchst du einmal Internet.",
  busy: "Unser Server hat gerade sehr viel zu tun, deshalb ist dein Notizbuch noch nicht offen. Es ist nichts verloren.",
  "server-error":
    "Beim Server ist gerade etwas schiefgelaufen, deshalb ist dein Notizbuch noch nicht offen. Es ist nichts verloren.",
  "not-stored":
    "Dieses Gerät konnte den Schlüssel zu deinem Notizbuch gerade nicht speichern oder lesen.",
};

/** Why the notebook opens later, and what the student can do. */
export interface OpensLater {
  readonly text: string;
  /** A try runs. The first one says so once it takes a while, one the student asked for at once. */
  readonly opening: boolean;
  /**
   * Back online it tries again by itself (`KeysState.status`), but one lost request on a connection
   * that lasts needs the student.
   */
  readonly retry: () => void;
}

/** What to say while the server hasn't told whether the notebook is locked here, once that takes long. */
export function useOpensLater(accountId: string): Option.Option<OpensLater> {
  const status = useAtomValue(KeysState.status(accountId));
  const slow = Option.contains(AsyncResult.value(useAtomValue(KeysState.slow(accountId))), true);
  const retry = KeysState.useRetryStatus(accountId);
  const unopened = NotebookKeys.unopened(status);

  const opening =
    status.waiting && (Option.isNone(AsyncResult.value(status)) ? slow : Option.isSome(unopened));

  return opening
    ? Option.some({
        text: "Dein Notizbuch wird geöffnet. Das dauert gerade etwas länger.",
        opening,
        retry,
      })
    : Option.map(unopened, (why) => ({ text: unopenedSentence[why], opening, retry }));
}
