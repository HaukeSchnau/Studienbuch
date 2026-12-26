import { Studienbuch } from "@stu/core";
import { CryptoSuite } from "@stu/e2ee";
import { Refusal } from "@stu/sync";
import {
  type Outbox,
  Ports,
  type Replaced,
  SyncClient,
  SyncQuery,
  WebSocketTransport,
} from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { ApiProtocol } from "../api/ApiProtocol.ts";
import { AuthApi } from "../auth/AuthApi.ts";
import { SessionStore } from "../auth/SessionStore.ts";
import { CrashReports } from "../crashes/CrashReports.ts";
import type { Keychain } from "../keychain/Keychain.ts";
import { Drafts } from "./Drafts.ts";
import { EngineScope } from "./EngineScope.ts";
import { Forgetting } from "./Forgetting.ts";
import { KeptRenewals } from "./KeptRenewals.ts";
import { Layers } from "./Layers.ts";

// The sync engine of the account signed in on a device, on that account's database, secrets and
// session. The app runs one for its own device; the Sync Lab runs one per virtual device, with its
// faults on the transport and the lifecycle.

export * as AccountEngine from "./AccountEngine.ts";

/**
 * The engine for `accountId` over `transport`, on the device's layers, with its data in memory on
 * a public computer. Lifecycle, CryptoSuite and Reactivity come from the caller, so the Lab can
 * steer them.
 */
export const layer = (
  accountId: string,
  publicComputer: boolean,
  transport: Layer.Layer<
    Ports.Transport,
    never,
    Layer.Services<typeof WebSocketTransport.layer>
  > = WebSocketTransport.layer,
) =>
  engine(publicComputer).pipe(
    Layer.provideMerge(transport),
    Layer.provideMerge(SessionStore.session(accountId)),
    Layer.provideMerge(Layers.account(accountId, publicComputer)),
  );

/**
 * The engine, which asks for the device's own seal (`Keys.ownSeal`) when the account renewed its
 * root key elsewhere. No answer counts as no seal, and the engine asks again on its next round. A
 * public computer keeps files in memory, so it fetches only those a screen opens. A file of its own
 * that a device lost is a bug, which a crash report counts by its class alone.
 */
const engine = (publicComputer: boolean) =>
  Layer.unwrap(
    Effect.map(KeptRenewals.ownSeal, (ownSeal) =>
      SyncClient.layer(Studienbuch.schema, {
        ownSeal,
        downloads: publicComputer ? "opened" : "all",
        blobLost: Effect.sync(() =>
          CrashReports.device.caught("js-error", Refusal.BlobLost.make()),
        ),
      }),
    ),
  ).pipe(
    Layer.provide(
      Layer.unwrap(
        Effect.map(Ports.Session, (session) => ApiProtocol.authenticated(session.token)),
      ),
    ),
  );

const forApp = (accountId: string, publicComputer: boolean) =>
  layer(accountId, publicComputer).pipe(
    Layer.provideMerge(Layer.mergeAll(CryptoSuite.layer, Layer.fresh(Reactivity.layer))),
  );

/** Where a screen's writes run (`EngineScope.run`). */
export const inEngineScope = EngineScope.run;

/** What an account's running engine offers: its rows, its secrets and its connection. */
export type Running = Layer.Success<ReturnType<typeof forApp>> | EngineScope.Service;

type Failure = Layer.Error<ReturnType<typeof forApp>>;

/** The device holds no session of the account, as once it signed out, so its engine stays off. */
export class SignedOut extends Schema.TaggedError<SignedOut, { readonly brand: unique symbol }>()(
  "AccountEngine.SignedOut",
  { accountId: Schema.String },
) {}

/** A change the sign-out's question didn't show waits or was refused; the newest command here. */
export class MoreUnsent extends Schema.TaggedError<MoreUnsent, { readonly brand: unique symbol }>()(
  "AccountEngine.MoreUnsent",
  { newest: Schema.Int },
) {}

/**
 * The device holds the last copy of an account whose school ended (`SessionStore.holdAtSchoolEnd`).
 * `Engines.forget` deletes it only with `lastCopy`, so a sign-out never does.
 */
export class LastCopy extends Schema.TaggedError<LastCopy, { readonly brand: unique symbol }>()(
  "AccountEngine.LastCopy",
  {},
) {}

/**
 * The device's running engines. An account's engine starts with the device when it holds the
 * account's session, or once a new session is kept, or else at its first use, and runs until
 * sign-out stops it, because its database may be open only once, and only a closed one can be
 * deleted. It keeps its data where the account's session chose at sign-in.
 */
export class Engines extends Context.Service<
  Engines,
  {
    /** The account's engine, while the device holds its session and hasn't begun to forget it. */
    readonly context: (
      accountId: string,
    ) => Effect.Effect<Context.Context<Running>, Failure | SignedOut>;
    /**
     * Signs the account out in one turn. `unsent` is what the question before showed, `None` if
     * unknown; a command it didn't show refuses (`moreThan`). Then the note (`Forgetting.begin`)
     * marks the point of no return, the engine stops, and `erase` deletes the rest and ends with
     * the session (`Forgetting.end`). No write and no engine of the account starts in between.
     */
    readonly forget: <E, R>(
      accountId: string,
      unsent: Option.Option<Unsent>,
      erase: Effect.Effect<void, E, R>,
      lastCopy?: boolean,
    ) => Effect.Effect<
      void,
      E | MoreUnsent | LastCopy | SqlError.SqlError | Keychain.Unavailable,
      R
    >;
    /**
     * Keeps a new session (`Forgetting.Service`): `session` runs in a turn of its own, after the
     * sign-outs the device left unfinished, so no sign-out deletes what it stores. Then the engine
     * of the account it holds starts.
     */
    readonly keep: <A, E, R>(
      session: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E | Forgetting.Unfinished | Keychain.Unavailable, R>;
  }
>()("@stu/app/infra/runtime/AccountEngine/Engines") {}

/**
 * What only this device holds, as the question before sign-out shows it: the client id the waiting
 * commands go out under, how many, the newest one's mutation id, 0 for none, the refused ones by
 * key and mutator, the versions a change here replaced by key and table, and the forms that still
 * hold what the student wrote (`Drafts`).
 */
export interface Unsent {
  readonly clientId: string;
  readonly count: number;
  readonly newest: number;
  readonly refusals: ReadonlyArray<{ readonly key: string; readonly name: string }>;
  readonly replaced: ReadonlyArray<{ readonly key: string; readonly table: string }>;
  readonly drafts: ReadonlyArray<{ readonly key: string }>;
}

/** A replaced version's name: a newer one of the same text is another. */
export const versionOf = ({ table, id, part, at }: Replaced.Key) =>
  [table, id, ...part, String(at)].join(" ");

/** `Unsent` of `SyncClient.outbox`, which lists the commands oldest first, and of the others. */
export const unsentOf = (
  {
    clientId,
    commands,
  }: { readonly clientId: string; readonly commands: ReadonlyArray<Outbox.Command> },
  refusals: ReadonlyArray<Outbox.Rejected>,
  replaced: ReadonlyArray<Replaced.Kept>,
  drafts: ReadonlyArray<string>,
): Unsent => ({
  clientId,
  count: commands.length,
  newest: commands.at(-1)?.mutationId ?? 0,
  refusals: refusals.map(({ clientId: sent, mutationId, name }) => ({
    key: `${sent} ${String(mutationId)}`,
    name,
  })),
  replaced: replaced.map((each) => ({ key: versionOf(each), table: each.table })),
  drafts: drafts.map((key) => ({ key })),
});

const isNew = (
  now: ReadonlyArray<{ readonly key: string }>,
  shown: ReadonlyArray<{ readonly key: string }>,
) => now.some(({ key }) => !shown.some((each) => each.key === key));

/**
 * Whether the device holds something that the question showing `shown` didn't. Ids only grow
 * under one client id, so a newer id is a newer command also when older ones were sent meanwhile. A
 * renumber starts a new client id from 1, so under another one every waiting command is new to it.
 */
export const moreThan = (now: Unsent, shown: Unsent) =>
  isNew(now.refusals, shown.refusals) ||
  isNew(now.replaced, shown.replaced) ||
  isNew(now.drafts, shown.drafts) ||
  (now.count > 0 && (now.clientId !== shown.clientId || now.newest > shown.newest));

const isStudents = (each: { readonly name: string }) => !Studienbuch.shownIn("automatic")(each);

/**
 * `Unsent` now, read in one transaction, so a change that settles is in one of the tables. What the app
 * did by itself, waiting or refused, is nothing the student could lose.
 */
export const onlyHere = SyncQuery.read({
  tables: [],
  queries: [SyncClient.outbox, SyncClient.refusals, SyncClient.replaced, Drafts.query],
  run: () =>
    Effect.map(
      Effect.all(
        [
          SyncClient.outbox.run(),
          SyncClient.refusals.run(),
          SyncClient.replaced.run(),
          Drafts.query.run(),
        ],
        { concurrency: 1 },
      ),
      ([waiting, refusals, replaced, drafts]) =>
        unsentOf(
          { ...waiting, commands: waiting.commands.filter(isStudents) },
          refusals.filter(isStudents),
          replaced,
          drafts,
        ),
    ),
});

/** `Engines` on the device's layers, one per device. */
export const engines = Layer.effect(Engines)(
  Effect.gen(function* () {
    const device = yield* Effect.context<Layer.Services<ReturnType<typeof forApp>>>();
    const leftovers = yield* Effect.context<Effect.Services<typeof Layers.finishSignOuts>>();
    const sessions = yield* SessionStore.Service;

    const running = new Map<
      string,
      {
        readonly scope: Scope.Closeable;
        readonly context: Context.Context<Running>;
        /** Held by each write of the account's rows or secrets, and by sign-out until it stops. */
        readonly writes: Semaphore.Semaphore;
        readonly stopped: Ref.Ref<boolean>;
      }
    >();

    // One turn at a time: an engine starts, an account signs out, or a new session is kept.
    const turns = yield* Semaphore.make(1);
    const scope = yield* Effect.scope;

    // Every first screen of a signed-in start asks for the engine, so the held account's starts as
    // soon as the device knows the account: with the device, and after each new session. A failure
    // is theirs to show: they ask again.
    const startHeld = Effect.suspend(() =>
      sessions.current.pipe(
        Effect.flatMap(
          Option.match({
            onNone: () => Effect.void,
            onSome: ({ accountId }) => Effect.ignore(engines.context(accountId)),
          }),
        ),
        Effect.forkIn(scope),
      ),
    );

    const stop = (accountId: string) =>
      Effect.suspend(() => {
        const known = running.get(accountId);
        running.delete(accountId);

        return known === undefined ? Effect.void : Scope.close(known.scope, Exit.void);
      });

    yield* Effect.addFinalizer(() =>
      turns.withPermit(
        Effect.forEach([...running.keys()], stop, { concurrency: 1, discard: true }),
      ),
    );

    const engines = Engines.of({
      context: (accountId) =>
        turns.withPermit(
          Effect.gen(function* () {
            const session = Option.filter(
              yield* sessions.current,
              (signed) => signed.accountId === accountId,
            );

            if (Option.isNone(session)) return yield* SignedOut.make({ accountId });
            const known = running.get(accountId);

            if (known !== undefined) return known.context;

            if ((yield* Effect.provide(Forgetting.pending, device)).includes(accountId)) {
              return yield* SignedOut.make({ accountId });
            }

            const scope = yield* Scope.make();

            const built = yield* Layer.buildWithScope(
              forApp(accountId, session.value.publicComputer),
              scope,
            ).pipe(
              Effect.provide(device),
              Effect.onError(() => Scope.close(scope, Exit.void)),
            );

            const writes = yield* Semaphore.make(1);
            const stopped = yield* Ref.make(false);
            const sync = Context.get(built, SyncClient.Service);
            const secrets = Context.get(built, Ports.DeviceSecrets);

            // A write after sign-out stopped the engine would land in a closed database, or keep a
            // secret the erase already deleted.
            const gated = <A, E>(write: Effect.Effect<A, E>) =>
              writes.withPermit(
                Effect.flatMap(Ref.get(stopped), (done) =>
                  done ? Effect.die(SignedOut.make({ accountId })) : write,
                ),
              );

            const context = built.pipe(
              Context.add(
                SyncClient.Service,
                SyncClient.Service.of({
                  ...sync,
                  mutate: (mutator, args, options) => gated(sync.mutate(mutator, args, options)),
                  mutateOrFile: (mutator, args, filing) =>
                    gated(sync.mutateOrFile(mutator, args, filing)),
                  mutateAllOrFile: (calls, filing) => gated(sync.mutateAllOrFile(calls, filing)),
                  mutateAll: (calls) => gated(sync.mutateAll(calls)),
                  redo: (rejected) => gated(sync.redo(rejected)),
                  restore: (replaced) => gated(sync.restore(replaced)),
                  forget: (replaced) => gated(sync.forget(replaced)),
                  unlock: (keys, records) => gated(sync.unlock(keys, records)),
                }),
              ),
              Context.add(
                Ports.DeviceSecrets,
                Ports.DeviceSecrets.of({
                  ...secrets,
                  set: (name, value) => gated(secrets.set(name, value)),
                  remove: (name) => gated(secrets.remove(name)),
                }),
              ),
              Context.add(EngineScope.Service, scope),
            );

            running.set(accountId, { scope, context, writes, stopped });

            return context;
          }),
        ),
      forget: (accountId, unsent, erase, lastCopy = false) =>
        turns.withPermit(
          Effect.gen(function* () {
            const known = running.get(accountId);

            const held = Option.filter(
              yield* sessions.current,
              (signed) => signed.accountId === accountId,
            );

            // In the turn, as the end may have come while the sign-out waited for it.
            if (!lastCopy && Option.exists(held, (signed) => signed.schoolEnded)) {
              return yield* LastCopy.make();
            }

            const kept = Option.exists(held, (signed) => !signed.publicComputer);

            const leave = Effect.gen(function* () {
              if (known !== undefined && Option.isSome(unsent)) {
                const now = yield* onlyHere
                  .run()
                  .pipe(
                    Effect.provideService(
                      SqlClient.SqlClient,
                      Context.get(known.context, SqlClient.SqlClient),
                    ),
                  );

                if (moreThan(now, unsent.value)) {
                  return yield* MoreUnsent.make({ newest: now.newest });
                }
              }

              // The note is the point of no return: until it's written, a failure leaves the
              // engine running and the account signed in. A public computer keeps nothing to note.
              yield* Effect.uninterruptible(
                Effect.gen(function* () {
                  if (kept) yield* Effect.provide(Forgetting.begin(accountId), leftovers);

                  if (known !== undefined) yield* Ref.set(known.stopped, true);

                  yield* stop(accountId);
                  yield* erase;
                }),
              );
            });

            // A write under way finishes first, and none starts after, so the outbox read here is
            // what sign-out deletes.
            yield* known === undefined ? leave : known.writes.withPermit(leave);
          }),
        ),
      keep: (session) =>
        turns
          .withPermit(Effect.andThen(Effect.provide(Layers.finishSignOuts, leftovers), session))
          .pipe(Effect.tap(() => startHeld)),
    });

    yield* startHeld;

    return engines;
  }),
).pipe(Layer.provide(AuthApi.layer));

/** `Forgetting.Service` on this device's engines (`Engines.keep`). */
const keeping = Layer.effect(Forgetting.Service)(
  Effect.map(Engines, (each) => Forgetting.Service.of({ keep: each.keep })),
);

/** The device's own layers with its engines, one value, so every atom runtime shares one build. */
export const device = Layer.mergeAll(keeping.pipe(Layer.provideMerge(engines)), AuthApi.layer).pipe(
  Layer.provideMerge(SessionStore.layer),
  Layer.provideMerge(Layers.app),
);

/** This device's running engine for `accountId`, for an atom runtime, with the device under it. */
export const app = (accountId: string) =>
  Layer.effectContext(Effect.flatMap(Engines, (each) => each.context(accountId))).pipe(
    Layer.provideMerge(device),
  );

/** `Engines.forget` on this device. */
export const forget = <E, R>(
  accountId: string,
  unsent: Option.Option<Unsent>,
  erase: Effect.Effect<void, E, R>,
  lastCopy?: boolean,
) => Effect.flatMap(Engines, (each) => each.forget(accountId, unsent, erase, lastCopy));

/**
 * Forgets `accountId` without asking about its unsent commands, but only if the device still holds
 * it when the turn comes (`Engines.forget`): a late answer about an account never touches the one
 * that holds the device by then, and one the device no longer holds left with everything it had.
 * It deletes a last copy too. `forgotten` runs before the session goes.
 */
export const forgetIfHeld = <E, R>(accountId: string, forgotten: Effect.Effect<void, E, R>) =>
  forget(
    accountId,
    Option.none(),
    Effect.gen(function* () {
      const store = yield* SessionStore.Service;
      const held = Option.filter(yield* store.current, (signed) => signed.accountId === accountId);

      if (Option.isNone(held)) return;
      const signedOut = Effect.andThen(forgotten, Effect.asVoid(store.forget));

      // A public computer's account kept everything in its engine, which `forget` stopped.
      if (held.value.publicComputer) return yield* signedOut;

      yield* Layers.endSignOut(accountId, signedOut);
    }),
    true,
  );
