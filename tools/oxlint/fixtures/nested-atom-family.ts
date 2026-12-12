import { SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Atom from "effect/reactivity/Atom";

export const draft = Atom.family((accountId: string) =>
  // oxlint-disable-next-line studienbuch/no-nested-atom-family -- fixture: an account's drafts by key
  Atom.family((key: string) => Atom.make(`${accountId}-${key}`)),
);

export const reading = Atom.family((accountId: string) =>
  // oxlint-disable-next-line studienbuch/no-nested-atom-family -- fixture: a query's family per account
  SyncQuery.family(Atom.runtime(Layer.empty), { keys: [accountId], run: Effect.succeed }),
);

// No directive: a query's family called at once for its one atom.
export const held = Atom.family((accountId: string) =>
  SyncQuery.family(Atom.runtime(Layer.empty), { keys: [accountId], run: Effect.succeed })(),
);

// No directive: one family keyed by both.
export const flat = Atom.family(
  ({ accountId, key }: { readonly accountId: string; readonly key: string }) =>
    Atom.make(`${accountId}-${key}`),
);
