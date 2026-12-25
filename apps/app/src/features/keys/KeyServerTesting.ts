import { Keys } from "@stu/api/Keys";
import { type AccountKey, CryptoSuite, Wrapper } from "@stu/e2ee";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Struct from "effect/Struct";

import { KeyServer } from "./KeyServer.ts";

// The server's keys in memory for tests, answering as `KeyStore` does for one account.

export * as KeyServerTesting from "./KeyServerTesting.ts";

export interface Stored {
  readonly records: ReadonlyArray<AccountKey.Record>;
  readonly wrappers: ReadonlyArray<Keys.Sealed>;
}

/** As `KeyStore.carries`: a renewal seals to no passkey link. */
const carries = ({ kind }: Wrapper.Statement) => kind !== Wrapper.kindByte.prf;

/** Whether two records hold the same public keys. */
export const samePublicKeys = (a: AccountKey.Record, b: AccountKey.Record) =>
  a.signingKey.every((byte, index) => byte === b.signingKey[index]) &&
  a.sealingKey.every((byte, index) => byte === b.sealingKey[index]);

const since = DateTime.makeUnsafe("2026-10-29T12:00:00Z");

const sameKey = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, index) => byte === b[index]);

/**
 * The session a call comes from, as a `Keys` request carries it. A test device gives its own
 * (`signIn`); calls without one share a session.
 */
export const Caller = Context.Reference<string>("KeyServerTesting.Caller", {
  defaultValue: () => "session",
});

/**
 * The server's keys in memory, answering as `KeyStore` does for one account. `seals` replaces what
 * a fetch answers, the way a server that plants a key would.
 */
export const make = Effect.gen(function* () {
  const stored = yield* Ref.make<Stored>({ records: [], wrappers: [] });
  const seals = yield* Ref.make(Option.none<ReadonlyArray<Keys.Sealed>>());
  // A stale read: `state` answers no records while `init` still sees them.
  const hideRecords = yield* Ref.make(false);
  // The next `init` or `addWrapper` takes effect, and its answer is lost on the way back.
  const loseAnswer = yield* Ref.make(false);
  // The next `addWrapper` is lost on the way and never reaches the server.
  const loseRequest = yield* Ref.make(false);
  // The key the account's notebook was sealed with, which the server knows by its key boxes.
  const sealedWith = yield* Ref.make(Option.none<AccountKey.Record>());
  // The root key the server derives for a demo account, and how often a device asked for it.
  const demoKey = yield* Ref.make(Option.none<Redacted.Redacted<Uint8Array>>());
  const demoAsked = yield* Ref.make(0);
  // `state` and `fetchSeals` don't answer, as without a network.
  const offline = yield* Ref.make(false);
  // The login each `addWrapper` and `newCard` carried, which only a card's has.
  const logins = yield* Ref.make<ReadonlyArray<Option.Option<string>>>([]);
  // `addWrapper` of a passkey or card finds the sign-in older than `Keys.freshSignInMinutes`.
  const notFresh = yield* Ref.make(false);
  // The cards the student hasn't confirmed, by wrapper id, each with the login that confirms it.
  const unconfirmed = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
  // The public keys of cards a newer card retired, which the server refuses from then on.
  const retired = yield* Ref.make<ReadonlyArray<Uint8Array>>([]);
  // The account's card signs in, so `newCard` stages a card for its read-back.
  const cardOnly = yield* Ref.make(false);

  // The card `newCard` staged, with its login, until `confirmCard` makes it the account's.
  const staged = yield* Ref.make(
    Option.none<{ readonly wrapper: Keys.Sealed; readonly login: string }>(),
  );

  // The login the account's card signs in with. An email account has none.
  const cardLogin = yield* Ref.make(Option.none<string>());
  // The wrappers whose session ended, as a removed device's, which `state` no longer lists.
  const unbound = yield* Ref.make<ReadonlyArray<string>>([]);
  // A removal made the root key due for renewal.
  const due = yield* Ref.make(false);
  // Until when that renewal waits for the student (`Keys.State.renewalWaitsUntil`).
  const waitsUntil = yield* Ref.make(Option.none<DateTime.Utc>());

  // As `FreshSignIn.isFresh`: a reset's password makes no fresh sign-in while that renewal waits.
  const stale = Effect.zipWith(
    Ref.get(notFresh),
    Ref.get(waitsUntil),
    (old, until) => old || Option.isSome(until),
  );

  // The renewals the server keeps, which `ownSeal` hands out (`Keys.Kept`).
  const kept = yield* Ref.make<ReadonlyArray<Keys.Kept>>([]);
  // The next automatic renewal is lost on the way and never reaches the server.
  const loseRotation = yield* Ref.make(false);
  // The server started on a restored backup, so it takes no automatic renewal (`KeyStore.quarantined`).
  const quarantined = yield* Ref.make(false);
  // A renewal sent again finds a notebook another device opened since, and leaves one due.
  const reopened = yield* Ref.make(false);
  // The credentials whose links the last renewals left out (`KeyStore.noteLinks`).
  const droppedLinks = yield* Ref.make<ReadonlySet<string>>(new Set());
  // A renewal sent again dropped a card made in the time the restore took back.
  const droppedCard = yield* Ref.make(false);
  // What the last `backup` holds.
  const saved = yield* Ref.make(Option.none<Effect.Effect<void>>());
  // The server runs the release before, which reads no `links` of a renewal, as after a rollback.
  const olderServer = yield* Ref.make(false);
  // Every renewal the server took.
  const rotations = yield* Ref.make<ReadonlyArray<Keys.Rotation>>([]);
  // The session that first sent each wrapper id, as `KeyStore` binds a wrapper to it.
  const bound = yield* Ref.make<ReadonlyMap<string, string>>(new Map());
  const signIns = yield* Ref.make(0);

  /** A new session, as a sign-in or "Kurz bestätigen" begins. */
  const signIn = Ref.modify(signIns, (count) => [`session-${count + 1}`, count + 1] as const);

  const bind = Effect.fn("KeyServerTesting.bind")(function* ({ statement }: Keys.Sealed) {
    const session = yield* Caller;

    yield* Ref.update(bound, (all) =>
      all.has(statement.id) ? all : new Map([...all, [statement.id, session]]),
    );
  });

  /** Whether `statement` is the device wrapper bound to `session`. */
  const isOwn = (
    statement: Wrapper.Statement,
    sessions: ReadonlyMap<string, string>,
    session: string,
  ) => statement.kind === Wrapper.kindByte.device && sessions.get(statement.id) === session;

  /** As `KeyStore.ownSeal`: the newest seal of the device wrapper bound to `session`. */
  const ownSeal = (session: string) =>
    Effect.map(
      Effect.all([Ref.get(stored), Ref.get(bound), Ref.get(kept)], { concurrency: 1 }),
      ([{ records, wrappers }, sessions, renewals]) =>
        Option.map(
          Option.fromNullishOr(
            wrappers.find(({ statement }) => isOwn(statement, sessions, session)),
          ),
          ({ seal }) => Keys.OwnSeal.make({ seal, records, kept: renewals }),
        ),
    );

  const answer = <A, E>(effect: Effect.Effect<A, E>) =>
    Effect.flatMap(effect, (value) =>
      Effect.flatMap(Ref.getAndSet(loseAnswer, false), (lost) =>
        lost ? Effect.fail(KeyServer.Unreachable.make()) : Effect.succeed(value),
      ),
    );

  // As `KeyStore` keeps them: one wrapper per id, so sending one again changes nothing.
  const withWrapper = (wrappers: ReadonlyArray<Keys.Sealed>, wrapper: Keys.Sealed) =>
    wrappers.some(({ statement }) => statement.id === wrapper.statement.id)
      ? wrappers
      : [...wrappers, wrapper];

  // A passkey or card needs a fresh sign-in, and a retired card never comes back.
  const admit = Effect.fn("KeyServerTesting.admit")(function* (wrapper: Keys.Sealed) {
    const { statement } = wrapper;

    if (
      statement.kind === Wrapper.kindByte.code &&
      (yield* Ref.get(retired)).some((key) => sameKey(key, statement.publicKey))
    ) {
      return yield* Keys.Invalid.make({ reason: "statement" });
    }

    if (statement.kind !== Wrapper.kindByte.device && (yield* stale)) {
      return yield* Keys.NotFresh.make();
    }

    // A passkey or card waits for a due renewal, as `KeyStore.admit` has it.
    if (statement.kind !== Wrapper.kindByte.device && (yield* Ref.get(due))) {
      return yield* Keys.Stale.make();
    }
  });

  // A new card retires every other card of the account, and its login signs in from then on.
  const add = Effect.fn("KeyServerTesting.add")(function* (
    wrapper: Keys.Sealed,
    login: Option.Option<Redacted.Redacted>,
  ) {
    const { statement } = wrapper;
    const card = statement.kind === Wrapper.kindByte.code;
    const { records, wrappers } = yield* Ref.get(stored);

    const others = wrappers.filter(
      (each) =>
        card &&
        each.statement.kind === Wrapper.kindByte.code &&
        !sameKey(each.statement.publicKey, statement.publicKey),
    );

    yield* Ref.update(retired, (all) => [
      ...all,
      ...others.map((each) => each.statement.publicKey),
    ]);

    yield* Ref.set(stored, {
      records,
      wrappers: withWrapper(
        wrappers.filter((each) => !others.includes(each)),
        wrapper,
      ),
    });

    yield* bind(wrapper);

    if (card) yield* Ref.set(unconfirmed, new Map());

    // Whoever found the old card may hold the root key, so a renewal is due (`KeyStore.makeTheCard`).
    if (others.length > 0) yield* Ref.set(due, true);

    if (card && (yield* Ref.get(cardOnly)) && Option.isSome(login)) {
      yield* Ref.set(cardLogin, Option.some(Redacted.value(login.value)));
    }
  });

  /** As `KeyStore.renew`, for an automatic renewal or one a review sends (`WaysIn.removeKept`). */
  const take = Effect.fn("KeyServerTesting.take")(function* (rotation: Keys.Rotation) {
    const { records, wrappers } = yield* Ref.get(stored);
    const gone = yield* Ref.get(unbound);
    const newest = records.at(-1);
    const renewed = rotation.wrappers.filter(({ statement }) => carries(statement));
    const takesLinks = !(yield* Ref.get(olderServer)) && !(yield* stale);
    const links = takesLinks ? (rotation.links ?? []) : [];
    const sealed = renewed.map(({ statement }) => statement.id);

    if (!(yield* Ref.get(due)) || newest === undefined) return yield* Keys.Stale.make();

    const endorsed = yield* Effect.filter(
      wrappers.filter(({ statement }) => carries(statement) && !gone.includes(statement.id)),
      ({ statement }) => Effect.orElseSucceed(Wrapper.verify(statement, newest), () => false),
      { concurrency: 1 },
    ).pipe(Effect.provide(CryptoSuite.layer));

    const listed = endorsed.map(({ statement }) => statement.id);

    if (
      rotation.record.generation !== newest.generation + 1 ||
      [...sealed].sort().join() !== [...listed].sort().join()
    ) {
      return yield* Keys.Stale.make();
    }

    const unsaid = yield* Ref.get(unconfirmed);
    const losesLink = wrappers.some(({ statement }) => !carries(statement));

    if (
      links.length === 0 &&
      sealed.every((id) => unsaid.has(id)) &&
      (losesLink || sealed.length === 0)
    ) {
      return yield* Keys.Invalid.make({ reason: "statement" });
    }

    yield* Ref.update(rotations, (all) => [...all, rotation]);
    yield* Ref.update(
      droppedLinks,
      (all) =>
        new Set([
          ...all,
          ...wrappers.flatMap(({ statement }) =>
            carries(statement) ? [] : [statement.credentialId],
          ),
        ]),
    );
    yield* Ref.set(due, false);
    yield* Ref.set(unbound, []);

    yield* Ref.update(staged, (waiting) =>
      Option.flatMap(waiting, ({ wrapper, login }) =>
        Option.map(
          Option.fromNullishOr(
            rotation.staged?.find(({ statement }) => statement.id === wrapper.statement.id),
          ),
          (renewed) => ({ wrapper: renewed, login }),
        ),
      ),
    );

    const taken = Keys.Kept.make({
      rotation: Keys.Rotation.make(Struct.omit(rotation, ["links"])),
      ended: Keys.Ended.make({ sessions: [], passkeys: [] }),
      receipt: `receipt-${rotation.record.generation}`,
    });

    yield* Ref.update(kept, (all) => [...all, taken]);
    yield* Ref.set(stored, {
      records: [...records, rotation.record],
      wrappers: [...renewed, ...links],
    });

    return taken;
  });

  /** As the nightly backup of the server's database. */
  const backup = Effect.gen(function* () {
    const refs = yield* Effect.all([Ref.get(stored), Ref.get(bound), Ref.get(kept)], {
      concurrency: 1,
    });

    yield* Ref.set(
      saved,
      Option.some(
        Effect.all([Ref.set(stored, refs[0]), Ref.set(bound, refs[1]), Ref.set(kept, refs[2])], {
          concurrency: 1,
          discard: true,
        }),
      ),
    );
  });

  /** Goes back to the last `backup`, as the restore procedure does. */
  const restore = Effect.gen(function* () {
    yield* Option.getOrElse(yield* Ref.get(saved), () => Effect.die("No backup to restore"));
    yield* Ref.set(due, false);
    yield* Ref.set(unbound, []);
    yield* Ref.set(quarantined, true);
  });

  /** As `WaysIn.resend` for one renewal, whose receipt it takes as valid. */
  const again = Effect.fn("KeyServerTesting.again")(function* (renewal: Keys.Kept) {
    const { records, wrappers } = yield* Ref.get(stored);
    const { record } = renewal.rotation;
    const held = records.find((each) => each.generation === record.generation);

    if (held !== undefined) return samePublicKeys(held, record) ? "applied" : "fork";

    if (record.generation !== (records.at(-1)?.generation ?? -1) + 1) return "stale";
    const listed = new Set(wrappers.map(({ statement }) => statement.id));

    yield* Ref.set(stored, {
      records: [...records, record],
      wrappers: renewal.rotation.wrappers.filter(
        ({ statement }) => carries(statement) && listed.has(statement.id),
      ),
    });
    yield* Ref.update(kept, (all) => [...all, renewal]);
    yield* Ref.set(due, yield* Ref.get(reopened));

    return "applied";
  });

  const server = KeyServer.Service.of({
    state: Effect.flatMap(
      Effect.all(
        [
          Ref.get(stored),
          Ref.get(hideRecords),
          Ref.get(offline),
          Ref.get(unbound),
          Ref.get(due),
          Ref.get(staged),
          Ref.get(bound),
          Effect.service(Caller),
          Ref.get(droppedCard),
          Ref.get(unconfirmed),
          Ref.get(droppedLinks),
          Ref.get(waitsUntil),
        ],
        { concurrency: 1 },
      ),
      ([
        { records, wrappers },
        hidden,
        away,
        gone,
        renewal,
        waiting,
        sessions,
        session,
        dropped,
        unsaid,
        leftOut,
        until,
      ]) => {
        if (away) return Effect.fail(KeyServer.Unreachable.make());

        const listed = wrappers
          .filter(({ statement }) => !gone.includes(statement.id))
          .map(({ statement }) =>
            Keys.Listed.make({
              statement,
              createdAt: since,
              own: isOwn(statement, sessions, session),
              confirmed: !unsaid.has(statement.id),
            }),
          );

        const linked = new Set(listed.map(({ statement }) => statement.credentialId));

        return Effect.succeed(
          Keys.State.make({
            records: hidden ? [] : records,
            wrappers: listed.filter(({ statement }) => !renewal || carries(statement)),
            untilRenewal: listed.filter(({ statement }) => renewal && !carries(statement)),
            droppedLink: [...leftOut].some((credential) => !linked.has(credential)),
            renewal,
            renewalWaitsUntil: Option.getOrNull(until),
            newPasswordUntil: Option.getOrNull(until),
            droppedCard: dropped,
            restoredTo: null,
            staged: Option.toArray(waiting).map(({ wrapper }) => wrapper.statement),
          }),
        );
      },
    ),
    init: (record, wrapper) =>
      Effect.flatMap(
        Effect.all([Ref.get(stored), Ref.get(sealedWith)], { concurrency: 1 }),
        ([{ records, wrappers }, sealer]): ReturnType<KeyServer.Service["Service"]["init"]> => {
          const [zero] = records;

          if (zero !== undefined && !samePublicKeys(zero, record)) {
            return Effect.fail(Keys.ChainExists.make());
          }

          if (
            zero === undefined &&
            Option.exists(sealer, (sealed) => !samePublicKeys(sealed, record))
          ) {
            return Effect.fail(Keys.KeysLost.make());
          }

          return answer(
            Ref.set(stored, {
              records: zero === undefined ? [record] : records,
              wrappers: withWrapper(wrappers, wrapper),
            }).pipe(Effect.andThen(bind(wrapper))),
          );
        },
      ),
    addWrapper: Effect.fn("KeyServerTesting.addWrapper")(function* (
      wrapper: Keys.Sealed,
      login: Option.Option<Redacted.Redacted>,
    ) {
      yield* Ref.update(logins, (all) => [...all, Option.map(login, Redacted.value)]);

      if (yield* Ref.getAndSet(loseRequest, false)) return yield* KeyServer.Unreachable.make();
      yield* admit(wrapper);

      return yield* answer(add(wrapper, login));
    }),
    newCard: Effect.fn("KeyServerTesting.newCard")(function* (
      wrapper: Keys.Sealed,
      login: Redacted.Redacted,
      signsIn: boolean,
    ) {
      yield* Ref.update(logins, (all) => [...all, Option.some(Redacted.value(login))]);
      yield* admit(wrapper);

      const { records, wrappers } = yield* Ref.get(stored);
      const unsaid = yield* Ref.get(unconfirmed);

      const counting = wrappers.some(
        ({ statement }) => statement.kind === Wrapper.kindByte.code && !unsaid.has(statement.id),
      );

      // As `KeyStore.newCard` for an app that confirms: beside the others, unless one signs in.
      if (!signsIn && (!(yield* Ref.get(cardOnly)) || !counting)) {
        yield* Ref.set(stored, { records, wrappers: withWrapper(wrappers, wrapper) });
        yield* Ref.set(
          unconfirmed,
          new Map([...unsaid, [wrapper.statement.id, Redacted.value(login)]]),
        );

        return yield* answer(Effect.as(bind(wrapper), "added" as const));
      }

      return yield* answer(
        Ref.set(staged, Option.some({ wrapper, login: Redacted.value(login) })).pipe(
          Effect.as("staged" as const),
        ),
      );
    }),
    confirmCard: Effect.fn("KeyServerTesting.confirmCard")(function* (login: Redacted.Redacted) {
      if (yield* Ref.get(offline)) return yield* KeyServer.Unreachable.make();

      const card = Option.filter(
        yield* Ref.get(staged),
        (each) => each.login === Redacted.value(login),
      );

      if (Option.isSome(card)) {
        return yield* answer(
          add(card.value.wrapper, Option.some(login)).pipe(
            Effect.andThen(Ref.set(cardLogin, Option.some(Redacted.value(login)))),
            Effect.andThen(Ref.set(staged, Option.none())),
          ),
        );
      }

      const unsaid = yield* Ref.get(unconfirmed);

      const beside = (yield* Ref.get(stored)).wrappers.find(
        ({ statement }) => unsaid.get(statement.id) === Redacted.value(login),
      );

      if (beside !== undefined) {
        const own = (yield* Ref.get(bound)).get(beside.statement.id) === (yield* Caller);

        // As `KeyStore.confirmCard`: only the first way in may wait longer than a fresh sign-in.
        const first = (yield* Ref.get(stored)).wrappers.every(
          ({ statement }) => statement.kind === Wrapper.kindByte.device || unsaid.has(statement.id),
        );

        if (!(own && first) && (yield* stale)) return yield* Keys.NotFresh.make();

        return yield* answer(add(beside, Option.some(login)));
      }

      // A resend after a lost answer: the card is the account's already.
      if (Option.contains(yield* Ref.get(cardLogin), Redacted.value(login))) return;

      return yield* Keys.Invalid.make({ reason: "unstaged" });
    }),
    fetchSeals: Effect.fn("KeyServerTesting.fetchSeals")(function* (method: Keys.Method) {
      if (yield* Ref.get(offline)) return yield* KeyServer.Unreachable.make();
      const { records, wrappers } = yield* Ref.get(stored);
      const kind = method._tag === "Passkey" ? Wrapper.kindByte.prf : Wrapper.kindByte.code;

      const found = wrappers.filter(
        ({ statement }) =>
          statement.kind === kind &&
          (method._tag !== "Passkey" || statement.credentialId === method.credentialId),
      );

      const answered = Option.getOrElse(yield* Ref.get(seals), () => found);

      return Keys.Seals.make({ records, wrappers: answered });
    }),
    // As `KeyStore.rotateKept`, which also checks the record and seals: the next generation once a
    // renewal is due, keeping exactly the listed wrappers the newest generation endorses, and the
    // staged card if the device sealed to it.
    rotate: Effect.fn("KeyServerTesting.rotate")(function* (rotation: Keys.Rotation) {
      if (yield* Ref.getAndSet(loseRotation, false)) return yield* KeyServer.Unreachable.make();

      if (yield* Ref.get(quarantined)) return yield* Keys.NotFresh.make();

      if (Option.isSome(yield* Ref.get(waitsUntil))) return yield* Keys.Stale.make();

      return yield* answer(take(rotation));
    }),
    resend: Effect.fn("KeyServerTesting.resend")(function* (renewals: ReadonlyArray<Keys.Kept>) {
      const outcomes: Array<Keys.Outcome> = [];

      for (const renewal of renewals) {
        const outcome = yield* again(renewal);
        outcomes.push(outcome);

        if (outcome !== "applied") break;
      }

      return yield* answer(Effect.succeed(Keys.Resent.make({ outcomes, dropped: [] })));
    }),
    demoRootKey: Effect.andThen(
      Ref.update(demoAsked, (count) => count + 1),
      Ref.get(demoKey),
    ),
  });

  return {
    server,
    stored,
    seals,
    hideRecords,
    loseAnswer,
    loseRequest,
    sealedWith,
    demoKey,
    demoAsked,
    offline,
    logins,
    notFresh,
    cardOnly,
    staged,
    cardLogin,
    unconfirmed,
    unbound,
    due,
    waitsUntil,
    olderServer,
    rotations,
    kept,
    loseRotation,
    quarantined,
    reopened,
    droppedCard,
    take,
    backup,
    restore,
    bound,
    signIn,
    ownSeal,
  };
});

export type Fake = Effect.Success<typeof make>;
