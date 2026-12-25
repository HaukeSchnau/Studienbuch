import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import type { Versions } from "./Versions.ts";

// What a replaced version's card does, whichever screen shows it.

export * as ReplacedState from "./ReplacedState.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

type Of = Versions.Shown["versions"];

/** A card's own name, so it shows its own failure and not that of one it replaced. */
export const cardOf = ([{ key, at }]: Of) => AccountEngine.versionOf({ ...key, at });

/** The device refused to take the version. `reason` is the refusal's tag. */
export class NotTaken extends Schema.TaggedError<NotTaken, { readonly brand: unique symbol }>()(
  "ReplacedState.NotTaken",
  { reason: Schema.String },
) {}

/**
 * Writes the card's version back into its entry, or brings the entry back; the engine sends it later.
 * The engine drops the card's others, which the entry then holds.
 */
export const take = Atom.family(
  ({ accountId }: { readonly accountId: string; readonly card: string }) =>
    runtime(accountId).fn<Of>()(([{ key }]) =>
      Effect.flatMap(SyncClient.Service, (sync) => sync.restore(key)).pipe(
        Effect.mapError((refused) => NotTaken.make({ reason: refused._tag })),
        AccountEngine.inEngineScope,
      ),
    ),
);

/** Lets the card's versions go: the entry stays as it is. */
export const leave = Atom.family((accountId: string) =>
  runtime(accountId).fn<Of>()((versions) =>
    Effect.flatMap(SyncClient.Service, (sync) =>
      Effect.forEach(versions, ({ key }) => sync.forget(key), { concurrency: 1, discard: true }),
    ).pipe(AccountEngine.inEngineScope),
  ),
);
