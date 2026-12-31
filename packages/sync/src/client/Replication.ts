/**
 * One round of sync over a connection: push the outbox from the first command the server hasn't
 * confirmed, then pull every page, each applied in one transaction that also settles the outbox
 * and replays what still waits. The supervisor runs a round after each connect and after pokes,
 * one at a time.
 */
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";
import type { Sync } from "../definition/Sync.ts";
import type { Command } from "../protocol/Command.ts";
import { Ids } from "../protocol/Ids.ts";
import type { Protocol } from "../protocol/Protocol.ts";
import { Refusal } from "../protocol/Refusal.ts";
import { BlobCache } from "./BlobCache.ts";
import { DeviceSchema } from "./DeviceSchema.ts";
import { Keyring } from "./Keyring.ts";
import { Outbox } from "./Outbox.ts";
import { Rebase } from "./Rebase.ts";
import { Rejoin } from "./Rejoin.ts";
import { Replaced } from "./Replaced.ts";
import { Sealing } from "./Sealing.ts";

export * as Replication from "./Replication.ts";

/** The connection dropped, or a response never came. The supervisor reconnects. */
export class Disconnected extends Schema.TaggedError<
  Disconnected,
  { readonly brand: unique symbol }
>()("SyncClient.Disconnected", {}) {}

/**
 * The server needs a newer app. `minimum` names the versions when the server said so in an error;
 * a socket closed with 4426 says only that this app is too old.
 */
export interface UpdateRequired {
  readonly minimum: Option.Option<{ readonly protocol: number; readonly schema: number }>;
}

/** The two calls of one connection. */
export interface Remote {
  readonly push: (
    request: Protocol.PushRequest,
  ) => Effect.Effect<Protocol.PushResponse, typeof Protocol.PushError.Type | Disconnected>;
  readonly pull: (
    request: Protocol.PullRequest,
  ) => Effect.Effect<Protocol.PullResponse, typeof Protocol.PullError.Type | Disconnected>;
}

/**
 * How a round ended. `retry`: the server answered `Retry`, or `Stale` kept coming, so the
 * supervisor waits and runs another round. `update-required` and `revoked` stop syncing.
 */
export type Outcome = "idle" | "retry" | "update-required" | "revoked";

/** Commands per push. */
export const pushBatch = 100;

/** Rows per pull page. */
export const pageRows = 1_000;

/** Rounds of push and pull before a round gives up and waits, when `Stale` keeps coming. */
const maxPasses = 8;

const encodeOutcomeUnknown = Schema.encodeEffect(Refusal.OutcomeUnknown);

/** What the engine does around a round's transactions. */
export interface Device {
  readonly definition: Sync.Definition;
  readonly actor: string;
  /** Updates the engine's status while a round runs. */
  readonly report: (
    change: Partial<{
      readonly pushing: boolean;
      readonly pulling: boolean;
      readonly updateRequired: Option.Option<UpdateRequired>;
      readonly held: Option.Option<Held>;
    }>,
  ) => Effect.Effect<void>;
  /** Runs `effect` in one transaction, then invalidates the tables it reports. */
  readonly commit: <A extends { readonly tables: Iterable<string> }, E>(
    effect: Effect.Effect<A, E, SqlClient.SqlClient>,
  ) => Effect.Effect<A, E | SqlError.SqlError>;
  /** After a commit that settled commands: completes their `confirmed` handles. */
  readonly settled: (settled: Outbox.Settled) => Effect.Effect<void>;
  /** After a commit that gave the outbox a new client id: each command's new id by its old one. */
  readonly renumbered: (renumbered: Renumbered) => Effect.Effect<void>;
  /** Wipes the device: data, outbox and keys. */
  readonly wipe: Effect.Effect<void, SqlError.SqlError>;
  /** Opens key boxes and sealed rows as pages arrive. */
  readonly opener: Rebase.Opener;
  readonly keyring: Keyring.Keyring;
  /** After a pull: opens boxes that waited for the account's keys, and picks up a renewed key. */
  readonly afterPull: Effect.Effect<void, SqlError.SqlError>;
  /**
   * The server lacks blobs a command names and took neither it nor any after it, so what the push
   * sealed of those goes, and a replay is due: until the blobs are up their keys and rows may change.
   * Uploads those the device holds again, and refuses the command of one it doesn't. Whether an
   * upload will bring the push on.
   */
  readonly blobsMissing: (
    outcome: typeof Protocol.BlobsMissing.Type,
  ) => Effect.Effect<boolean, SqlError.SqlError>;
  /** Fetches the device's own seal and unlocks with it, if it reaches `generation`. */
  readonly renewTo: (generation: number) => Effect.Effect<boolean, SqlError.SqlError>;
}

export interface Renumbered {
  readonly from: string;
  readonly to: string;
  readonly ids: ReadonlyMap<number, number>;
}

type Step =
  | "done"
  | "again"
  | "stale"
  | "snapshot"
  | "forgotten"
  | "keys-behind"
  | "key-missing"
  | "old-epoch"
  | "no-verdict"
  | "uploading"
  | "retry"
  | "revoked?"
  | "renumber-after-pull"
  | "compare-after-pull"
  | Exclude<Outcome, "idle" | "retry">;

/**
 * Why `Seal`s wait. `retry`: the server asked for them later. `key-missing` and `old-epoch`: see
 * `Sealing.Blocked`. `rejoined`: the student reviews them first, as the device rejoined the chain.
 * `no-verdict`: this build gives the first of them none (`Rebase.replay`).
 */
export type Held =
  /** The account has no key record on the server. */
  | "no-key-record"
  /** The server and the device hold different newest generations. */
  | "keys-behind"
  | "retry"
  | "key-missing"
  | "old-epoch"
  | "rejoined"
  | "no-verdict";

/** Where a round's push stands: what the server confirmed, and the generation it asked for. */
interface Fence {
  pushedUpTo: number;
  keysBehind: number | null;
  /**
   * The command up to which this pass's pushes saw the server answer each as the device's own, or
   * hold another under its id (`others`). Only those it answered settle with the pull. The server's
   * count says nothing of the rest: a copy of the device's database, as one restored from a backup
   * runs, may have used their ids.
   */
  answered: number;
  /** Ids under which the server holds another command than the device's. */
  others: Array<number>;
  /**
   * How many commands the server counts under this client id, as a push's answer or the pull said.
   * A pass after a `ClientUnknown` starts with the count of the pull before, and compares every
   * command up to it.
   */
  counted: number | null;
  /** The pass follows the pull a `ClientUnknown` asked for: a command refused alone is another's. */
  confirms: boolean;
  /**
   * Commands per push. Halved after `ClientUnknown`, to find the first another copy's id holds, and
   * doubled after each answer, as the device's own commands follow.
   */
  limit: number;
  /** `Outbox.Meta.resumeThrough` when the pass began. */
  resumeThrough: number | null;
}

export const make = (device: Device) => {
  const { definition, actor } = device;
  let held = Option.none<Held>();

  /** Reports why `Seal` commands don't go out, when that changed. */
  const hold = (reason: Option.Option<Held>) => {
    if (Option.getOrNull(held) === Option.getOrNull(reason)) return Effect.void;
    held = reason;

    return device.report({ held: reason });
  };

  /** Reports `key` while `effect` runs, so a pull's flag also covers applying its pages. */
  const flagged = <A, E, R>(key: "pushing" | "pulling", effect: Effect.Effect<A, E, R>) =>
    Effect.andThen(
      device.report({ [key]: true }),
      Effect.ensuring(effect, device.report({ [key]: false })),
    );

  const updateRequired = (minimum: { readonly protocol: number; readonly schema: number }) =>
    Effect.as(
      device.report({ updateRequired: Option.some({ minimum: Option.some(minimum) }) }),
      "update-required" as const,
    );

  /**
   * Gives the outbox another client id, numbered from `after + 1` after `first`, inside the
   * caller's transaction.
   */
  const renumberTo = Effect.fnUntraced(function* (
    to: string,
    first: ReadonlyArray<Outbox.Command> = [],
    after = 0,
  ) {
    const { clientId: from } = yield* Outbox.meta;

    return { from, to, ids: yield* Outbox.renumber(to, first, after) } satisfies Renumbered;
  });

  /** A new client id for an outbox the server can't place under the old one. */
  const renumber = Effect.gen(function* () {
    const to = yield* Ids.random;

    // The drafts of sealed commands name earlier commands by their old ids, so they run again.
    const { renumbered } = yield* device.commit(
      Effect.gen(function* () {
        const renumbered = yield* renumberTo(to);
        const replayed = yield* Rebase.replay(definition, actor);

        return { renumbered, tables: [...replayed, DeviceSchema.keys.outbox] };
      }),
    );

    yield* device.renumbered(renumbered);
  });

  /**
   * How many commands the server counts under one of the device's earlier client ids: it answers a
   * push of none with its count, or names it in `EpochChanged`. An id bound to another account
   * holds none of the device's. The server answers `UpdateRequired` here only after a deploy since
   * the request before, so the round ends as on a dropped connection, and the next request says it.
   */
  const countOf = Effect.fnUntraced(function* (
    remote: Remote,
    clientId: string,
    syncEpoch: string,
  ) {
    const result = yield* Effect.result(
      remote.push({ clientId, syncEpoch, contract: definition.contract, commands: [] }),
    );

    if (Result.isSuccess(result)) return result.success.lastMutationId;
    const error = result.failure;

    switch (error._tag) {
      case "Sync.EpochChanged":
        return error.lastMutationId;
      case "Sync.ClientUnknown":
        return 0;
      case "SyncClient.Disconnected":
        return yield* error;
      case "Sync.OutOfOrder":
      case "Sync.UpdateRequired":
      case "Sync.DeviceRevoked":
        return yield* Disconnected.make();
    }
  });

  /**
   * The server's database came back from a backup (ADR 0021). Every space comes back whole with the
   * next pull. What settled under earlier ids past the server's count goes first: under the oldest
   * id, taken back for its own commands only, then the rest under a new id; a hole, a new id at once.
   */
  const recover = Effect.fnUntraced(function* (remote: Remote, changed: Protocol.EpochChanged) {
    const to = yield* Ids.random;
    const counts = new Map<string, number>();

    for (const clientId of yield* Outbox.earlier) {
      counts.set(clientId, yield* countOf(remote, clientId, changed.syncEpoch));
    }

    const { renumbered } = yield* device.commit(
      Effect.gen(function* () {
        yield* Rebase.forgetCursors;
        const { clientId: held } = yield* Outbox.meta;
        const taken = yield* Outbox.takeEarlier(counts);
        const gapless = yield* Outbox.restore(changed.lastMutationId, changed.syncEpoch);
        // The restored server holds nothing past its count, so what the push sealed of those seals
        // again: the key it took may be one whose box the restore took back (`Keyring.currentKey`).
        yield* Outbox.forgetSealedAfter(changed.lastMutationId);
        const first = taken.flatMap((each) => each.commands);
        const [oldest] = taken;

        const renumbered =
          oldest === undefined
            ? gapless
              ? Option.none()
              : Option.some(yield* renumberTo(to))
            : oldest.resumable
              ? Option.some(yield* renumberTo(oldest.clientId, first, oldest.count))
              : Option.some(yield* renumberTo(to, first));

        // The commands of the id held until now follow on from its count when no hole stopped them
        // and no other earlier id's go before them, so they can go back to it at their own ids.
        if (oldest?.resumable === true) {
          yield* Outbox.resumeThrough(
            oldest.count + oldest.commands.length,
            taken.length === 1 && gapless
              ? { clientId: held, after: changed.lastMutationId }
              : null,
          );
        }

        const replayed = yield* Rebase.replay(definition, actor);
        yield* Outbox.setReplayDue(false);

        return {
          renumbered,
          tables: [...replayed, DeviceSchema.keys.outbox, DeviceSchema.keys.spaces],
        };
      }),
    );

    if (Option.isSome(renumbered)) yield* device.renumbered(renumbered.value);
  });

  /**
   * The next batch after `pushedUpTo`, its sealed commands sealed and kept as they leave. One
   * transaction, so a replay outside the round, as unlocking runs, changes a command before the
   * batch reads it or after the batch kept its seal, which the replay then leaves alone.
   */
  const batch = Effect.fnUntraced(function* (pushedUpTo: number, limit: number) {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const meta = yield* Outbox.meta;
        const waiting = yield* Outbox.after(pushedUpTo, limit);
        const awaiting = yield* Rebase.awaitingSnapshot;
        const rejoined = yield* Rejoin.holds;
        const uploading = yield* BlobCache.uploading;

        // After a restore the server reuses versions, so a version the device saw before it may
        // name another row there now. A write based on one waits for its space's snapshot.
        const early = (
          writes: ReadonlyArray<{ readonly space: string; readonly base: Command.Base }>,
        ) => writes.some((write) => write.base._tag === "AtVersion" && awaiting.has(write.space));

        // Spaces whose epoch 0 a command of this batch opens: later ones in it need no box. A
        // batch the server didn't take carries no box for the next one.
        const opening = new Set<string>();

        // A sealed command seals only now, under the space's current key epoch. One that can't
        // yet, on a locked device or without its space's key, holds back every command after it.
        const commands: Array<Command.Any> = [];
        let blocked = Option.none<Sealing.Blocked>();

        for (const command of waiting) {
          if (command.mode === "Mutate") {
            commands.push(Outbox.asMutate(command));
            continue;
          }

          // Nothing sealed leaves before the student's review renews (`Rejoin`).
          if (rejoined) {
            blocked = Option.some("rejoined");
            break;
          }

          const sent = command.sealed;

          const writes = sent?.writes ?? (command.failure === null ? command.writes : null) ?? [];

          const sealed = early(writes)
            ? "held"
            : (sent ?? (yield* Sealing.seal(command, actor, device.keyring, opening)));

          // A reason of its keys or its space comes first, because a photo that uploads would hide
          // from the student what only they can solve. The upload goes on meanwhile.
          if (Predicate.isString(sealed)) {
            blocked = Option.some(sealed);
            break;
          }

          // The server would answer `BlobsMissing`. The end of the upload runs a round, which seals
          // the command under the keys of that time.
          if (uploading.has(command.mutationId)) {
            blocked = Option.some("uploading");
            break;
          }

          if (sent === null) yield* Outbox.keepSealed(sealed);
          else for (const box of sent.boxes) opening.add(box.space);

          commands.push(sealed);
        }

        // A command without drafts, or held as `early`, goes once its space's snapshot is whole.
        const snapshot = Option.contains(blocked, "held") && awaiting.size > 0;

        return { meta, waiting: waiting.length, commands, blocked, snapshot };
      }),
    );
  });

  /**
   * Sends the outbox from `fence.pushedUpTo` on, a batch at a time. After any failure the next
   * round starts again at the first command the device hasn't settled, and sends nothing newer
   * than what the server confirms.
   */
  const push = Effect.fnUntraced(function* (remote: Remote, fence: Fence) {
    for (;;) {
      // Past the server's count a command would apply under this client id, ahead of one that
      // moves, so after another's the push sends only what the server compares.
      const room =
        fence.others.length > 0 && fence.counted !== null
          ? fence.counted - fence.pushedUpTo
          : fence.limit;

      // Under a client id taken back after a restore only its own commands go out, so a copy that
      // settled others under the ids after them meets no count that covers those.
      const resumed =
        fence.resumeThrough === null ? fence.limit : fence.resumeThrough - fence.pushedUpTo;

      const { meta, waiting, commands, blocked, snapshot } = yield* batch(
        fence.pushedUpTo,
        Math.max(0, Math.min(fence.limit, room, resumed)),
      );

      // Every waiting command up to the server's count is compared: the pull settles them and
      // moves the rest.
      if (fence.others.length > 0 && (room <= 0 || waiting === 0)) {
        fence.answered = fence.pushedUpTo;

        return "renumber-after-pull";
      }

      // The taken-back id's own commands are through: the pull settles them and moves the rest.
      if (fence.resumeThrough !== null && (resumed <= 0 || waiting === 0)) {
        return "renumber-after-pull";
      }

      // The server took every command up to here, held ones included.
      if (waiting === 0) {
        yield* hold(Option.none());

        // A server that counts more commands than the device made holds a copy's under this id.
        return fence.counted === null || fence.counted <= meta.lastMutationId
          ? "done"
          : "renumber-after-pull";
      }

      if (commands.length === 0) {
        // No step of the device's ends the review, so the student learns why.
        if (Option.contains(blocked, "rejoined")) yield* hold(Option.some("rejoined"));

        if (snapshot) return "snapshot";
        const reason = Option.getOrUndefined(blocked);

        // Newer rows or another build give the command a verdict. Everything after it waits too.
        if (reason === "held") return "no-verdict";

        return reason === "key-missing" || reason === "old-epoch" || reason === "uploading"
          ? reason
          : "retry";
      }

      const result = yield* Effect.result(
        remote.push({
          clientId: meta.clientId,
          syncEpoch: meta.syncEpoch,
          contract: definition.contract,
          commands,
        }),
      );

      if (Result.isFailure(result)) {
        const error = result.failure;

        switch (error._tag) {
          case "SyncClient.Disconnected":
            return yield* error;
          case "Sync.OutOfOrder": {
            const [next] = yield* Outbox.after(error.expected - 1, 1);

            // The server waits for a command the device settled, as one that lost commands
            // without a new restore epoch does: what waits takes a new client id.
            if (next?.mutationId !== error.expected) return "renumber-after-pull";

            // An answer that moves nothing would send the same batch forever.
            if (fence.pushedUpTo === error.expected - 1) return "retry";
            fence.pushedUpTo = error.expected - 1;

            // The server no longer holds what it answered from here on.
            fence.answered = Math.min(fence.answered, fence.pushedUpTo);
            continue;
          }

          case "Sync.EpochChanged":
            yield* recover(remote, error);

            return "again";
          case "Sync.ClientUnknown":
            // The server holds another command under one of these ids, as a copy of the device's
            // database sends. Those before it may be the device's own, which halving the batch
            // finds, and they settle with the pull.
            if (commands.length > 1) {
              fence.limit = Math.ceil(commands.length / 2);
              continue;
            }

            // So may those after it, and this one, if a push of it arrived altered. The pull
            // tells how far the server counts, and the next pass compares this one and every
            // one after it up to there.
            if (!fence.confirms) return "compare-after-pull";

            // Until the push compared them all, only those before the first of `others` settle.
            fence.others.push(++fence.pushedUpTo);
            continue;
          case "Sync.UpdateRequired":
            return yield* updateRequired(error.minimum);
          case "Sync.DeviceRevoked":
            return "revoked?";
        }
      }

      const response = result.success;

      // The server stops at the first command it doesn't take. It applied or refused each one before
      // that as the device's own, just now or from its records, so those settle with the pull
      // however the push ends.
      const stop = response.outcomes.findIndex(
        (outcome) => outcome._tag !== "Applied" && outcome._tag !== "Rejected",
      );

      const answers = stop === -1 ? response.outcomes : response.outcomes.slice(0, stop);
      const reached = answers.at(-1)?.mutationId;

      // Past the first of `others`, none settles until the push compared every one.
      if (reached !== undefined && fence.others.length === 0) fence.answered = reached;

      // The server has no record of how a command under this id ended. The pull names the ids it
      // forgot, and the device decides each of its commands among them before sending more, even
      // when the server counts more than the device made.
      if (response.outcomes.some((outcome) => outcome._tag === "Forgotten")) return "forgotten";

      if (response.outcomes.some((outcome) => outcome._tag === "Retry")) {
        yield* hold(Option.some("retry"));

        return "retry";
      }

      if (response.outcomes.some((outcome) => outcome._tag === "Stale")) return "stale";

      for (const outcome of response.outcomes) {
        if (outcome._tag === "BlobsMissing") {
          const goesUp = yield* device.blobsMissing(outcome);
          yield* replayIfDue;

          return goesUp ? "uploading" : "stale";
        }

        // Another device of the account may publish the record any time, so the round backs off
        // and asks again.
        if (outcome._tag === "NoKeyRecord") {
          yield* hold(Option.some("no-key-record"));

          return "retry";
        }

        if (outcome._tag === "KeysBehind") {
          fence.keysBehind = outcome.generation;

          return "keys-behind";
        }
      }

      // Every outcome is `Applied` or `Rejected` here.
      if (reached === undefined || reached <= fence.pushedUpTo) return "retry";
      fence.pushedUpTo = reached;
      fence.counted = response.lastMutationId;
      fence.limit = Math.min(pushBatch, fence.limit * 2);
    }
  });

  /**
   * Sorts the commands among the ids the server forgot (ADR 0040). One made a margin after `before`
   * stays for a new client id. An older one counts as applied when the rows hold its effect, else as
   * `SyncClient.OutcomeUnknown`. Newest first, so an edit the device's later one replaced is held.
   */
  const decide = Effect.fnUntraced(function* (
    settledMutationId: number,
    through: number,
    before: DateTime.Utc,
    last: number,
    refusals: Protocol.PullResponse["refusals"],
  ) {
    const keep = new Set<number>();
    const refused: Array<Outbox.Refused> = [];
    const madeAfter = DateTime.toEpochMillis(before) + Outbox.forgottenMargin;
    const reason = yield* Effect.orDie(encodeOutcomeUnknown(Refusal.OutcomeUnknown.make({})));

    const held: Array<Outbox.Command> = [];
    const commands = yield* Outbox.after(settledMutationId, through - settledMutationId);

    // The device's commands after the forgotten ids that the server holds records of and didn't
    // refuse. When the rows hold a forgotten edit followed by these, one of them replaced it. They
    // still go again, for the server to compare them with its records.
    const refusedIds = new Set(refusals.map((each) => each.mutationId));

    const ran = (yield* Outbox.after(through, last - through)).filter(
      (command) =>
        command.failure === null &&
        !Outbox.sentEmpty(command) &&
        !refusedIds.has(command.mutationId),
    );

    for (const command of [...commands].reverse()) {
      // A command that changed nothing decides nothing, unless it is too new for the server's.
      if (command.at < madeAfter && (command.failure !== null || Outbox.sentEmpty(command))) {
        continue;
      }

      if (command.at >= madeAfter) keep.add(command.mutationId);
      else if (
        (yield* Rebase.holds(definition, actor, command, held)) ||
        (ran.length > 0 && (yield* Rebase.holds(definition, actor, command, [...held, ...ran])))
      ) {
        held.unshift(command);
      } else refused.unshift({ mutationId: command.mutationId, reason });
    }

    return { keep, refused };
  });

  /**
   * Applies one page in one transaction: the spaces and base rows, and on the last page the settled
   * commands, with `part` a new client id for the rest, and a replay when anything changed since.
   * `replay_due` carries that across pages and across a pull that a drop or a crash cut short: a
   * replay on every page cost 8 times as much on wasm. The push's `fence` learns the server's count.
   */
  const apply = Effect.fnUntraced(function* (
    response: Protocol.PullResponse,
    fence: Fence,
    part: boolean,
  ) {
    const now = yield* Clock.currentTimeMillis;
    const to = yield* Ids.random;
    const { answered } = fence;
    const last = response.lastMutationId;

    if (last !== null) fence.counted = last;

    const result = yield* device.commit(
      Effect.gen(function* () {
        const meta = yield* Outbox.meta;
        yield* Outbox.setSyncEpoch(response.syncEpoch);
        const { tables, completed } = yield* Rebase.applyPull(response, now, device.opener);

        // Only the last page carries a last mutation id. The server's count may take in another
        // copy's commands under this id, so only those the push saw it answer as the device's
        // own settle.
        const through = last === null ? null : Math.min(last, answered);

        // The ids the server forgot that the device may hold commands under.
        const forgotten =
          last === null || response.forgotten === undefined
            ? undefined
            : { ...response.forgotten, through: Math.min(last, response.forgotten.through) };

        const decided =
          last === null || forgotten === undefined
            ? { keep: new Set<number>(), refused: [] }
            : yield* decide(
                meta.settledMutationId,
                forgotten.through,
                forgotten.before,
                last,
                response.refusals,
              );

        // After a forgotten id only the device's own decisions settle. The push stopped there, so
        // the server hasn't compared the commands after it with its records, which may be another
        // copy's: they go again, as they were sent, and the server answers them as duplicates.
        const settled =
          through === null
            ? Option.none<Outbox.Settled>()
            : Option.some(
                yield* forgotten === undefined
                  ? Outbox.settle(
                      through,
                      response.refusals.filter((refusal) => refusal.mutationId <= through),
                      now,
                      new Set(fence.others),
                    )
                  : Outbox.settle(forgotten.through, decided.refused, now, decided.keep),
              );

        // The push asked for it, a command under a forgotten id is newer than every forgotten
        // answer, or the server counts more commands than the device made and nothing waits that
        // it could still answer as the device's own: what waits moves to a new client id.
        const parted =
          (last !== null && part) ||
          decided.keep.size > 0 ||
          (last !== null && last > meta.lastMutationId && (yield* Outbox.waiting) === 0);

        // The server took nothing after `last`, so what the push sent of those seals again.
        const unsent = last !== null && !parted && (yield* Outbox.forgetSealedAfter(last));

        // Once every command of a client id taken back settled, the rest goes back to the id held
        // before at its own ids, so a backup holding them meets the count. Those the server holds
        // another command for go first, under a new id of their own, and the return waits for them.
        const returnTo = meta.resumeThrough === null ? null : meta.returnTo;

        const kept =
          meta.resumeThrough === null ? 0 : yield* Outbox.waitingThrough(meta.resumeThrough);

        const renumbered = parted
          ? Option.some(
              yield* returnTo === null || kept > 0
                ? renumberTo(to)
                : renumberTo(returnTo.clientId, [], returnTo.after),
            )
          : Option.none();

        if (parted && returnTo !== null && kept > 0) yield* Outbox.resumeThrough(kept, returnTo);

        const refused = Option.exists(settled, (each) => each.refused.length > 0);

        // A sealed command in a space whose snapshot was due ran without drafts, so it seals only
        // after a replay on the whole space, even one that brought no rows.
        const changed =
          meta.replayDue ||
          unsent ||
          tables.size > 0 ||
          completed.length > 0 ||
          Option.isSome(renumbered) ||
          Option.exists(settled, (each) => each.applied.length > 0) ||
          refused;

        // A page before the last replays only where it put a row under an id the overlay holds in
        // another encrypted table, which the screens would otherwise show twice until the end.
        const replay = changed && (!response.more || (yield* Rebase.clashes(definition)));
        const replayed = replay ? yield* Rebase.replay(definition, actor) : [];
        yield* Outbox.setReplayDue(changed && !replay);

        // On the rows with the overlay on top, which now show whether an entry holds a value again.
        const pruned = last !== null && (yield* Replaced.prune(definition, now));

        return {
          settled,
          renumbered,
          tables: [
            ...tables,
            ...replayed,
            DeviceSchema.keys.spaces,
            DeviceSchema.keys.outbox,
            ...(refused ? [DeviceSchema.keys.refusals] : []),
            ...(pruned || Option.exists(settled, (each) => each.replaced)
              ? [DeviceSchema.keys.replaced]
              : []),
          ],
        };
      }),
    );

    if (Option.isSome(result.renumbered)) yield* device.renumbered(result.renumbered.value);

    if (Option.isSome(result.settled)) yield* device.settled(result.settled.value);
  });

  /** Replays the outbox when a page changed base rows and no replay followed, as after a cut. */
  const replayIfDue = Effect.gen(function* () {
    if (!(yield* Outbox.meta).replayDue) return;

    yield* device.commit(
      Effect.gen(function* () {
        const tables = yield* Rebase.replay(definition, actor);
        yield* Outbox.setReplayDue(false);

        return { tables };
      }),
    );
  });

  const cursors = Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql<{ readonly space: string; readonly version: number }>`
      select id as space, version from sync_space where version is not null order by id
    `;
  });

  const pull = Effect.fnUntraced(function* (remote: Remote, fence: Fence, part: boolean) {
    for (;;) {
      const meta = yield* Outbox.meta;
      const before = yield* cursors;

      const result = yield* Effect.result(
        remote.pull({
          clientId: meta.clientId,
          syncEpoch: meta.syncEpoch,
          contract: definition.contract,
          cursors: before,
          settledMutationId: meta.settledMutationId,
          limit: pageRows,
        }),
      );

      if (Result.isFailure(result)) {
        const error = result.failure;

        // Pages before the cut changed base rows: the screens get a replay on them now.
        yield* replayIfDue;

        switch (error._tag) {
          case "SyncClient.Disconnected":
            return yield* error;
          case "Sync.EpochChanged":
            yield* recover(remote, error);

            return "again";
          case "Sync.ClientUnknown":
            yield* renumber;

            return "again";
          case "Sync.UpdateRequired":
            return yield* updateRequired(error.minimum);
          case "Sync.DeviceRevoked":
            yield* device.wipe;

            return "revoked";
        }
      }

      yield* apply(result.success, fence, part);

      if (!result.success.more) {
        yield* device.afterPull;

        return "done";
      }

      // Another page that moves no cursor would be asked for forever.
      const moved = new Map(before.map((cursor) => [cursor.space, cursor.version]));
      const after = yield* cursors;

      if (
        after.length === before.length &&
        after.every((cursor) => moved.get(cursor.space) === cursor.version)
      ) {
        return "retry";
      }
    }
  });

  /** One round over `remote`. Fails only when the connection does. */
  const round = Effect.fnUntraced(function* (remote: Remote) {
    let counted: number | null = null;
    /** An earlier pass stopped at a command that waits for its blob, and pulled since. */
    let uploading = false;

    for (let pass = 0; pass < maxPasses; pass++) {
      const { settledMutationId, resumeThrough } = yield* Outbox.meta;

      const fence: Fence = {
        pushedUpTo: settledMutationId,
        keysBehind: null,
        answered: settledMutationId,
        others: [],
        counted,
        confirms: counted !== null,
        limit: pushBatch,
        resumeThrough,
      };

      counted = null;
      const pushed: Step = yield* flagged("pushing", push(remote, fence));

      if (pushed === "update-required") return pushed;

      // A restored server is pulled whole, whatever an earlier pass saw.
      if (pushed === "again") {
        uploading = false;
        continue;
      }

      // Still only the blob is missing, and no answer waits for a pull. The end of the upload runs
      // the next round.
      if (pushed === "uploading" && uploading && fence.answered === settledMutationId) {
        yield* hold(Option.none());

        return "idle";
      }

      const part = pushed === "renumber-after-pull";
      const pulled: Step = yield* flagged("pulling", pull(remote, fence, part));

      if (pulled === "update-required" || pulled === "revoked") return pulled;

      if (pulled === "again") {
        uploading = false;
        continue;
      }

      // The pull settled what the server answered and moved the rest to a new client id, unless it
      // stopped short.
      if (part) {
        if (pulled === "retry") return "retry";
        continue;
      }

      if (pushed === "compare-after-pull") {
        if (pulled === "retry") return "retry";
        counted = fence.counted;
        continue;
      }

      if (pushed === "stale" || pushed === "forgotten") continue;

      // The pull brought the snapshot the push waited for, unless it stopped short.
      if (pushed === "snapshot") {
        if (pulled === "retry") return "retry";
        continue;
      }

      // The server took the account's keys as renewed past this device's. The pull dropped what
      // the push sent, and the device's own seal brings the newer keys to seal it again with.
      if (pushed === "keys-behind") {
        if (fence.keysBehind !== null && (yield* device.renewTo(fence.keysBehind))) continue;
        yield* hold(Option.some("keys-behind"));

        return "retry";
      }

      // The pull may have brought what the push waited for: the box of the key, as a renewal's own
      // keys count only once listed, the newer epoch, or rows that give the command its verdict.
      // Then the push goes on at once rather than after a backoff.
      if (pushed === "key-missing" || pushed === "old-epoch" || pushed === "no-verdict") {
        const waits =
          pushed === "key-missing"
            ? yield* Keyring.keyMissing
            : pushed === "old-epoch"
              ? (yield* Keyring.takenBack).size > 0
              : yield* Outbox.undrafted;

        if (pulled === "done" && !waits) {
          yield* hold(Option.none());
          continue;
        }

        yield* hold(Option.some(pushed));

        return "retry";
      }

      if (pushed === "retry" || pushed === "revoked?" || pulled === "retry") return "retry";

      // The pull may have brought a reason the student has to know, such as a key a restore took
      // back, or the upload may have ended, so the next pass tries once more.
      if (pushed === "uploading") {
        uploading = true;
        continue;
      }

      // A command that arrived during the round goes out in the next pass.
      if ((yield* Outbox.after(fence.pushedUpTo, 1)).length === 0) return "idle";
    }

    return "retry";
  });

  return { round, replayIfDue } as const;
};
