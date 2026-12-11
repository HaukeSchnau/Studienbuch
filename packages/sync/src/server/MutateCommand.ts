/**
 * A readable table's command on the server: the same mutator runs again on the server's rows,
 * after the declared spaces are locked and the account's membership in each is checked, and it
 * may refuse. As on the device, the account's role decides on the rows it wrote. Then the
 * membership rules of the tables it wrote apply.
 */
import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Sync } from "../definition/Sync.ts";
import type { Command } from "../protocol/Command.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { Tx } from "../transaction/Tx.ts";
import { Decision } from "./Decision.ts";
import { Membership } from "./Membership.ts";
import { PostgresTx } from "./PostgresTx.ts";
import { SyncSchema } from "./SyncSchema.ts";

export * as MutateCommand from "./MutateCommand.ts";

const isTxRefusal = Schema.is(Tx.Refused);

/** The decision on a failed invocation or run. Without a verdict the command waits for a fix. */
const settle = Effect.fnUntraced(function* (
  mutator: Sync.AnyMutator,
  version: number,
  cause: Cause.Cause<{ readonly _tag: string }>,
) {
  const refused = yield* Sync.verdict(mutator, version, cause);

  if (Option.isSome(refused)) return Decision.Refused({ reason: refused.value });
  yield* Effect.logError("A command gets no verdict on the server", cause).pipe(
    Effect.annotateLogs({ mutator: mutator.name }),
  );

  return Decision.Retry();
});

export const decide = Effect.fn("MutateCommand.decide")(function* (
  account: string,
  command: Command.Mutate,
) {
  const definition = yield* SyncSchema.Service;
  const mutator = definition.byName.mutators.Mutate.get(command.name);

  if (mutator === undefined) {
    return yield* Decision.refuse(Refusal.UnknownMutator.make({ mutator: command.name }));
  }

  // A newer app's command reached the server before its release did, or arguments it can't run.
  const invoked = yield* Effect.exit(Sync.invoke(mutator, command.version, command.args));

  if (Exit.isFailure(invoked)) return yield* settle(mutator, command.version, invoked.cause);

  const { spaces, run } = invoked.value;
  const locked = yield* Decision.lock(account, spaces);

  for (const space of [...new Set(spaces)].sort()) {
    const held = locked.get(space);

    if (held?.role === undefined || held.role === null) {
      return yield* Decision.refuse(Refusal.NotMember.make({ space }));
    }
  }

  const { tx, written } = yield* PostgresTx.tracked({
    actor: account,
    writes: mutator.writes,
    spaces,
    asMember: true,
  });

  const ran = yield* Effect.exit(Effect.provideService(run, Tx.Service, tx));

  if (Exit.isFailure(ran)) return yield* settle(mutator, command.version, ran.cause);

  // `PostgresTx` dies on a write outside the declared spaces, so each row's space is locked.
  for (const row of written()) {
    const held = locked.get(row.space);

    if (
      held?.role === undefined ||
      held.role === null ||
      !Sync.mayWrite(definition, held.role, held.kind.name, row.table)
    ) {
      return yield* Decision.refuse(Refusal.NotAllowed.make({ space: row.space }));
    }
  }

  const advanced = yield* Decision.advanced(locked);

  const accounts = yield* Membership.apply(
    definition,
    advanced.map(({ space }) => space),
    mutator.writes,
  ).pipe(
    Effect.provideService(Tx.Service, tx),
    // The rows it reads are the ones the command just wrote through their codec.
    Effect.catchIf(isTxRefusal, Effect.die),
  );

  return Decision.Applied({ spaces: advanced, accounts });
});
