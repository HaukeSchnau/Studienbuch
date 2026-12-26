import { SyncClient, type Outbox } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";

// What a refused change's card does, whichever screen shows it and whoever refused it: the server,
// or this device once the form had gone (`SyncClient.mutateOrFile`).

export * as RefusalsState from "./RefusalsState.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

/** Where the engine keeps a refused command. */
export type Key = Pick<Outbox.Rejected, "clientId" | "mutationId">;

/** The card of a refused command, which shows its own retry's failure, not that of one it replaced. */
export const cardOf = ({ clientId, mutationId, at }: Outbox.Rejected) =>
  `${clientId} ${String(mutationId)} ${String(at)}`;

/** A retry the device refused again. `reason` is the new refusal's tag. */
export class RetryFailed extends Schema.TaggedError<
  RetryFailed,
  { readonly brand: unique symbol }
>()("RefusalsState.RetryFailed", { reason: Schema.String }) {}

const letGo = (refused: Key) => Effect.flatMap(SyncClient.Service, (sync) => sync.dismiss(refused));

/** A card's retry: its change, what hangs on it in order, and a refusal that has no use after it. */
interface Retry {
  readonly refused: Key;
  readonly hanging: ReadonlyArray<Key>;
  readonly settles?: Key | undefined;
}

/**
 * "Nochmal versuchen" on `card`: runs the change again from its stored arguments, and once it works,
 * those that hung on it. One of them refused again keeps a card of its own.
 */
export const retry = Atom.family(
  ({ accountId }: { readonly accountId: string; readonly card: string }) =>
    runtime(accountId).fn<Retry>()(({ refused, hanging, settles }) =>
      Effect.gen(function* () {
        const sync = yield* SyncClient.Service;

        // Gone already, as after a second tap, so nothing ran that the rest could follow.
        if (Option.isNone(yield* sync.redo(refused))) return;

        yield* Effect.forEach(hanging, (each) => Effect.ignore(sync.redo(each)), {
          concurrency: 1,
          discard: true,
        });

        if (settles !== undefined) yield* letGo(settles);
      }).pipe(
        Effect.mapError((again) => RetryFailed.make({ reason: again._tag })),
        AccountEngine.inEngineScope,
      ),
    ),
);

/** "Verwerfen": lets a card's refused changes go, in the order given. */
export const dismiss = Atom.family((accountId: string) =>
  runtime(accountId).fn<ReadonlyArray<Key>>()((refused) =>
    Effect.forEach(refused, letGo, { concurrency: 1, discard: true }).pipe(
      AccountEngine.inEngineScope,
    ),
  ),
);
