import { assert, it } from "@effect/vitest";
import { Notebook, NotebookProfile } from "@stu/core";
import { AccountKey, CryptoSuite, SealedBlob } from "@stu/e2ee";
import { SyncClient } from "@stu/sync/client";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Redacted from "effect/Redacted";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { SessionStore } from "../auth/SessionStore.ts";
import { Device } from "../device/Device.ts";
import { Names } from "../device/Names.ts";
import { Keychain } from "../keychain/Keychain.ts";
import { AccountEngine } from "./AccountEngine.ts";
import { EngineScope } from "./EngineScope.ts";
import { Forgetting } from "./Forgetting.ts";
import { Layers } from "./Layers.ts";

const isSignedOut = Schema.is(AccountEngine.SignedOut);

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

const signedIn = (accountId: string) => ({
  accountId,
  token: Redacted.make(`token-${accountId}`),
  demo: false,
});

const engines = (device: string) =>
  AccountEngine.engines.pipe(
    Layer.provideMerge(SessionStore.layer),
    Layer.provideMerge(Layers.device({ name: device })),
  );

/**
 * What the test does to the device's keychain: hold the next root key it stores until `release`,
 * and fail the next write of a forgetting note while `failNote` is set.
 */
class Tamper extends Context.Service<
  Tamper,
  {
    readonly reached: Deferred.Deferred<void>;
    readonly release: Deferred.Deferred<void>;
    readonly failNote: Ref.Ref<boolean>;
  }
>()("@stu/app/infra/runtime/AccountEngine.browser.test/Tamper") {}

/** `engines`, on a keychain the test tampers with (`Tamper`). */
const tamperedEngines = (device: string) =>
  AccountEngine.engines.pipe(
    Layer.provideMerge(SessionStore.layer),
    Layer.provideMerge(
      Layer.effect(Keychain.Store)(
        Effect.gen(function* () {
          const store = yield* Keychain.Store;
          const tamper = yield* Tamper;

          const set = (name: string, value: string) => {
            if (name.endsWith(".root-key")) {
              return Deferred.succeed(tamper.reached, undefined).pipe(
                Effect.andThen(Deferred.await(tamper.release)),
                Effect.andThen(store.set(name, value)),
              );
            }

            if (!name.startsWith("forgetting.")) return store.set(name, value);

            return Effect.flatMap(Ref.getAndSet(tamper.failNote, false), (fail) =>
              fail
                ? Effect.fail(Keychain.Unavailable.make({ operation: "set", cause: "locked" }))
                : store.set(name, value),
            );
          };

          return Keychain.Store.of({ ...store, set });
        }),
      ),
    ),
    Layer.provideMerge(
      Layer.effect(Tamper)(
        Effect.all(
          {
            reached: Deferred.make<void>(),
            release: Deferred.make<void>(),
            failNote: Ref.make(false),
          },
          { concurrency: 1 },
        ),
      ),
    ),
    Layer.provideMerge(Layers.device({ name: device })),
  );

/** What sign-out deletes of an account the device keeps once it began, ending with its session. */
const erase = (accountId: string) =>
  Layers.endSignOut(
    accountId,
    Effect.flatMap(SessionStore.Service, (store) => store.forget),
  );

const notebook = Notebook.Id.make("nb-lena");

/** Lena's engine, offline, with her notebook as a pull leaves it, so she can write to it. */
const lenasEngine = Effect.gen(function* () {
  const sessions = yield* SessionStore.Service;
  const engines = yield* AccountEngine.Engines;

  yield* sessions.signedIn(signedIn("lena"), false);
  const engine = yield* engines.context("lena");
  const sync = Context.get(engine, SyncClient.Service);
  const sql = Context.get(engine, SqlClient.SqlClient);

  yield* sync.setOffline(true);
  yield* sql`insert into sync_space (id, kind, role, version) values (${notebook}, 'notebook', 'owner', 1)`;
  yield* sql`insert into base_row (space, tbl, id, version, data) values (${notebook}, 'Notebook', ${notebook}, 1, '{"schoolId":"demo"}')`;

  return sync;
});

const nameLena = (sync: SyncClient.Interface) =>
  sync.mutate(NotebookProfile.set, { notebook, displayName: lena, adult: false });

/** The commands the account's engine still has to send, from a new start of it. */
const unsentOf = (accountId: string) =>
  Effect.flatMap(AccountEngine.Engines, (engines) =>
    Effect.flatMap(
      engines.context(accountId),
      (context) => Context.get(context, SyncClient.Service).status.get,
    ),
  );

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** What a question before sign-out would show of Lena's changes now. */
const shown = Effect.flatMap(AccountEngine.Engines, (engines) =>
  Effect.flatMap(engines.context("lena"), (context) =>
    AccountEngine.onlyHere
      .run()
      .pipe(Effect.provideService(SqlClient.SqlClient, Context.get(context, SqlClient.SqlClient))),
  ),
);

// The engine picks the account's storage when it opens: on disk only for a session the device
// keeps, so a public computer's account writes nothing that outlives it. Without a session there is
// no engine, as after sign-out.
it.effect("opens an account's engine where its session chose, and none without one", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;

    const inMemory = (accountId: string) =>
      Effect.map(engines.context(accountId), (context) =>
        Context.get(context, Device.PublicComputer),
      );

    yield* sessions.signedIn(signedIn("lena"), false);

    const kept = yield* inMemory("lena");
    const withoutSession = yield* Effect.flip(inMemory("tom"));

    yield* engines.forget("lena", Option.none(), erase("lena"));
    yield* sessions.signedIn(signedIn("tom"), true);

    const publicComputer = yield* inMemory("tom");

    yield* engines.forget("tom", Option.none(), sessions.forget);

    assert.deepStrictEqual(
      { kept, withoutSession: withoutSession._tag, publicComputer },
      { kept: false, withoutSession: "AccountEngine.SignedOut", publicComputer: true },
    );
  }).pipe(Effect.provide(engines("engines"))),
);

// A screen still on the way out asks for the engine while sign-out deletes the account. Answering
// it would open the database again, and an open database can't be deleted.
it.effect("signs out while a screen asks for the engine, which stays off", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const asked = yield* Deferred.make<Exit.Exit<unknown, unknown>>();

    yield* sessions.signedIn(signedIn("lena"), false);
    yield* engines.context("lena");

    const signedOut = yield* Effect.exit(
      engines.forget(
        "lena",
        Option.none(),
        engines.context("lena").pipe(
          Effect.exit,
          Effect.flatMap((exit) => Deferred.succeed(asked, exit)),
          Effect.forkScoped,
          Effect.andThen(erase("lena")),
        ),
      ),
    );

    const answer = yield* Deferred.await(asked);

    assert.isTrue(Exit.isSuccess(signedOut), "sign-out finished");
    assert.deepStrictEqual(
      Option.map(Exit.findErrorOption(answer), isSignedOut),
      Option.some(true),
    );
  }).pipe(Effect.scoped, Effect.provide(engines("engines-leaving"))),
);

// "Abmelden" showed the changes it would lose before its question, by their client id and newest
// mutation id. One saved after it is lost only when the question asks again with it.
it.effect("refuses to sign out when a change was saved after the question, and keeps it", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;

    // The question showed none, then the name was saved.
    const before = yield* shown;

    yield* nameLena(sync);

    const refused = yield* Effect.flip(engines.forget("lena", Option.some(before), erase("lena")));

    const still = yield* unsentOf("lena");

    yield* engines.forget("lena", Option.some(yield* shown), erase("lena"));

    assert.deepStrictEqual(
      { refused: refused._tag, waiting: still.waiting, signedIn: yield* sessions.current },
      { refused: "AccountEngine.MoreUnsent", waiting: 1, signedIn: Option.none() },
    );
  }).pipe(Effect.provide(engines("engines-unsent"))),
);

// Swiped away with something in it: nothing but this device holds it.
it.effect("refuses to sign out when a form still holds what the student wrote", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    yield* lenasEngine;
    const sql = Context.get(yield* engines.context("lena"), SqlClient.SqlClient);
    const before = yield* shown;

    yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
      store.set("homework-touched-new", '{"title":"Aufsatz"}'),
    ).pipe(
      Effect.provide(
        KeyValueStore.layerSql().pipe(Layer.provide(Layer.succeed(SqlClient.SqlClient)(sql))),
      ),
    );

    const text = yield* Effect.flip(engines.forget("lena", Option.some(before), erase("lena")));
    const asked = yield* shown;

    // A photo chosen for a lesson's homework, whose sheet has no word yet.
    yield* sql`
      insert into homework_draft_photo (draft, hash, ref, ct) values ('new-c-1-2026-11-20', 'h', '{}', x'00')
    `;

    const photo = yield* Effect.flip(engines.forget("lena", Option.some(asked), erase("lena")));

    const more = "AccountEngine.MoreUnsent";
    assert.deepStrictEqual([text._tag, photo._tag], [more, more]);
    assert.deepStrictEqual((yield* shown).drafts, [
      { key: "homework-touched-new" },
      { key: "homework-touched-new-c-1-2026-11-20" },
    ]);
  }).pipe(Effect.provide(engines("engines-draft"))),
);

// The first start keeps its step with the answers, and a sheet keeps a text that was emptied again.
it.effect("only what the student entered in a form is something to lose", () =>
  Effect.gen(function* () {
    yield* lenasEngine;
    const engines = yield* AccountEngine.Engines;
    const sql = Context.get(yield* engines.context("lena"), SqlClient.SqlClient);

    const start = { step: "who", name: null, adult: null, chosen: null, termId: "2026-1" };

    const kept: ReadonlyArray<readonly [key: string, value: object, counts: boolean]> = [
      ["onboarding-draft", { ...start, step: "courses", card: "declined" }, false],
      ["onboarding-draft", { ...start, name: "" }, false],
      ["onboarding-draft", { ...start, name: "Lena" }, true],
      ["onboarding-draft", { ...start, adult: false }, true],
      ["grade-touched-new-2026-1-ma", { note: "" }, false],
      ["grade-touched-new-2026-1-ma", { note: "Stochastik" }, true],
      // Emptying the note of a grade that has one is a change of its own.
      ["grade-touched-klausur", { note: "", base: { note: "Stochastik" } }, true],
      // "Den anderen Text nehmen" leaves nothing of the student's.
      ["grade-touched-klausur", { base: {} }, false],
    ];

    const found = yield* Effect.forEach(
      kept,
      ([key, value]) =>
        Effect.gen(function* () {
          const store = yield* KeyValueStore.KeyValueStore;
          yield* store.clear;
          yield* store.set(key, json(value));

          return (yield* shown).drafts.map((draft) => draft.key);
        }).pipe(
          Effect.provide(
            KeyValueStore.layerSql().pipe(Layer.provide(Layer.succeed(SqlClient.SqlClient)(sql))),
          ),
        ),
      { concurrency: 1 },
    );

    assert.deepStrictEqual(
      found,
      kept.map(([key, , counts]) => (counts ? [key] : [])),
    );
  }).pipe(Effect.provide(engines("engines-entered"))),
);

// A change saved after the question can settle before the answer: it comes back refused, or it took
// away another device's text. It left the outbox by then, and a card holds the only copy.
it.effect("refuses to sign out when a card came after the question, and keeps it", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    yield* lenasEngine;
    const sql = Context.get(yield* engines.context("lena"), SqlClient.SqlClient);
    const first = yield* shown;

    yield* sql`
      insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
      values (${first.clientId}, 1, 'homework.create', 1, '{"title":"Aufsatz"}', 0,
        '{"_tag":"Sync.BadEnvelope"}')
    `;

    const lost = yield* Effect.flip(engines.forget("lena", Option.some(first), erase("lena")));
    const before = yield* shown;

    yield* sql`
      insert into sync_replaced (space, tbl, id, part, data, at)
      values ('nb-lena', 'Homework', 'hw-1', 'title', '{"title":"Aufsatz"}', 0)
    `;

    const refused = yield* Effect.flip(engines.forget("lena", Option.some(before), erase("lena")));
    const after = yield* shown;

    const more = "AccountEngine.MoreUnsent";

    // The question comes again with it, and the student's answer counts.
    yield* engines.forget("lena", Option.some(after), erase("lena"));

    assert.deepStrictEqual(
      { refused: [lost._tag, refused._tag], refusals: 1, replaced: after.replaced.length },
      { refused: [more, more], refusals: after.refusals.length, replaced: 1 },
    );
  }).pipe(Effect.provide(engines("engines-refused"))),
);

// "Konto löschen": the account and its unsent changes are gone on the server, so the device leaves
// without the question, and what waits goes with the database. A new session starts empty.
it.effect("a deletion leaves without the question and discards the changes that wait", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;

    yield* nameLena(sync);
    const before = (yield* shown).count;

    yield* AccountEngine.forgetIfHeld("lena", Effect.void);
    const left = yield* sessions.current;

    yield* engines.keep(sessions.signedIn(signedIn("lena"), false));
    const engine = yield* engines.context("lena");
    const spaces = yield* Context.get(engine, SqlClient.SqlClient)`select id from sync_space`;

    assert.deepStrictEqual(
      { before, left, after: (yield* unsentOf("lena")).waiting, spaces: spaces.length },
      { before: 1, left: Option.none(), after: 0, spaces: 0 },
    );
  }).pipe(Effect.provide(engines("engines-deleted"))),
);

// Someone who can't unlock the app confirmed "Abmelden" on its lock screen while the answer that the
// account went with its school was being kept. The sign-out gets its turn after it, and would delete
// the last copy.
it.effect("a sign-out that waited behind the school's end leaves the last copy", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const answer = yield* Deferred.make<void>();
    yield* lenasEngine;

    const holding = yield* Effect.forkChild(
      engines.keep(Effect.andThen(Deferred.await(answer), sessions.holdAtSchoolEnd("lena"))),
      { startImmediately: true },
    );

    const leaving = yield* Effect.forkChild(
      Effect.flip(engines.forget("lena", Option.none(), erase("lena"))),
      { startImmediately: true },
    );

    yield* Deferred.succeed(answer, undefined);
    yield* Fiber.join(holding);
    const refused = yield* Fiber.join(leaving);
    const held = yield* sessions.current;

    const spaces = yield* Context.get(yield* engines.context("lena"), SqlClient.SqlClient)`
      select id from sync_space
    `;

    yield* AccountEngine.forgetIfHeld("lena", Effect.void);

    assert.deepStrictEqual(
      {
        refused: refused._tag,
        held: Option.map(held, (signed) => signed.schoolEnded),
        spaces: spaces.length > 0,
        left: Option.isNone(yield* sessions.current),
      },
      {
        refused: "AccountEngine.LastCopy",
        held: Option.some(true),
        spaces: true,
        left: true,
      },
    );
  }).pipe(Effect.provide(engines("engines-last-copy"))),
);

// Lena signed out and Tom signed in before the answer about Lena's deletion arrived. The answer
// concerns Lena, who left with everything she had, so Tom's session and data stay.
it.effect("a late deletion of an account the device no longer holds leaves the one it holds", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    yield* lenasEngine;
    yield* engines.forget("lena", Option.none(), erase("lena"));

    yield* engines.keep(sessions.signedIn(signedIn("tom"), false));
    const toms = Context.get(yield* engines.context("tom"), SqlClient.SqlClient);
    yield* toms`insert into sync_space (id, kind, role, version) values ('nb-tom', 'notebook', 'owner', 1)`;

    yield* AccountEngine.forgetIfHeld("lena", Effect.void);

    const spaces = yield* Context.get(yield* engines.context("tom"), SqlClient.SqlClient)<{
      readonly id: string;
    }>`select id from sync_space`;

    assert.deepStrictEqual(
      {
        holder: Option.map(yield* sessions.current, (signed) => signed.accountId),
        spaces: spaces.map((row) => row.id),
      },
      { holder: Option.some("tom"), spaces: ["nb-tom"] },
    );
  }).pipe(Effect.provide(engines("engines-late-deletion"))),
);

// A refusal's write goes on after the screen that caused it unmounts, and stops at sign-out.
it.effect("work in the engine's scope outlives the screen that waits for it, not the engine", () =>
  Effect.gen(function* () {
    const engine = yield* Scope.make();

    const inEngine = <A, E>(effect: Effect.Effect<A, E>) =>
      AccountEngine.inEngineScope(effect).pipe(Effect.provideService(EngineScope.Service, engine));

    const started = yield* Deferred.make<void>();
    const gate = yield* Deferred.make<void>();
    const written = yield* Deferred.make<void>();

    const screen = yield* Deferred.succeed(started, undefined).pipe(
      Effect.andThen(Deferred.await(gate)),
      Effect.andThen(Deferred.succeed(written, undefined)),
      inEngine,
      Effect.forkChild,
    );

    yield* Deferred.await(started);
    yield* Fiber.interrupt(screen);
    yield* Deferred.succeed(gate, undefined);
    yield* Deferred.await(written);

    const pending = yield* Deferred.make<void>();

    const late = yield* Deferred.succeed(pending, undefined).pipe(
      Effect.andThen(Effect.never),
      inEngine,
      Effect.forkChild,
    );

    yield* Deferred.await(pending);
    yield* Scope.close(engine, Exit.void);

    assert.isTrue(Exit.hasInterrupts(yield* Fiber.await(late)));
  }),
);

// The server forgot the device's client id after the question, so the engine renumbered its outbox
// under a new one from 1. A change saved after that has a lower id than the question showed and is
// still one it didn't show.
it.effect("refuses to sign out when a change was saved after the outbox was renumbered", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;
    const sql = Context.get(yield* engines.context("lena"), SqlClient.SqlClient);

    yield* nameLena(sync);
    yield* nameLena(sync);
    yield* nameLena(sync);

    const before = yield* shown;

    // What `Outbox.renumber` leaves after the first two were sent: the third, now 1, under a new id.
    yield* sql`delete from sync_outbox where mutation_id < 3`;
    yield* sql`update sync_outbox set mutation_id = 1`;
    yield* sql`update sync_meta set client_id = 'renumbered', last_mutation_id = 1, settled_mutation_id = 0 where id = 1`;

    yield* nameLena(sync);

    const refused = yield* Effect.flip(engines.forget("lena", Option.some(before), erase("lena")));

    const now = yield* shown;

    assert.deepStrictEqual(
      { before, refused: refused._tag, now },
      {
        before: {
          clientId: before.clientId,
          count: 3,
          newest: 3,
          refusals: [],
          replaced: [],
          drafts: [],
        },
        refused: "AccountEngine.MoreUnsent",
        now: {
          clientId: "renumbered",
          count: 2,
          newest: 2,
          refusals: [],
          replaced: [],
          drafts: [],
        },
      },
    );
  }).pipe(Effect.provide(engines("engines-renumbered"))),
);

// The keychain refuses the forgetting note. Before the note nothing has happened, so the student
// stays signed in on a working engine and can save, and "Abmelden" says it didn't work.
it.effect("leaves the engine working when the forgetting note can't be written", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const tamper = yield* Tamper;
    const sync = yield* lenasEngine;

    yield* Ref.set(tamper.failNote, true);

    const failed = yield* Effect.flip(
      engines.forget("lena", Option.some(yield* shown), erase("lena")),
    );

    const saved = yield* Effect.exit(nameLena(sync));

    assert.deepStrictEqual(
      {
        failed: failed._tag,
        saved: Exit.isSuccess(saved),
        signedIn: Option.map(yield* sessions.current, (signed) => signed.accountId),
        waiting: (yield* shown).count,
      },
      { failed: "Keychain.Unavailable", saved: true, signedIn: Option.some("lena"), waiting: 1 },
    );
  }).pipe(Effect.provide(tamperedEngines("engines-note-fails"))),
);

// A renumber lands while sign-out reads the outbox. The client id and the commands come from one
// transaction, so the read can't pair the old client id with the new numbering.
it.effect("reads the outbox and its client id together while a renumber lands", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;
    const sql = Context.get(yield* engines.context("lena"), SqlClient.SqlClient);

    yield* nameLena(sync);
    yield* nameLena(sync);
    yield* nameLena(sync);

    const question = yield* shown;

    // The fourth change arrives after the question, and the first two reach the server.
    yield* nameLena(sync);
    yield* sql`delete from sync_outbox where mutation_id < 3`;

    // Takes the connection first, so the renumber below queues behind its first statement.
    const reading = yield* Effect.forkChild(
      AccountEngine.onlyHere.run().pipe(Effect.provideService(SqlClient.SqlClient, sql)),
      { startImmediately: true },
    );

    // What `Outbox.renumber` does: 3 and 4 become 1 and 2 under a new client id.
    const renumbering = yield* Effect.forkChild(
      sql.withTransaction(
        Effect.andThen(
          sql`update sync_outbox set mutation_id = mutation_id - 2`,
          sql`update sync_meta set client_id = 'renumbered', last_mutation_id = 2, settled_mutation_id = 0 where id = 1`,
        ),
      ),
      { startImmediately: true },
    );

    const read = yield* Fiber.join(reading);
    yield* Fiber.join(renumbering);

    assert.deepStrictEqual(
      { read, refuses: AccountEngine.moreThan(read, question) },
      {
        read: {
          clientId: question.clientId,
          count: 2,
          newest: 4,
          refusals: [],
          replaced: [],
          drafts: [],
        },
        refuses: true,
      },
    );
  }).pipe(Effect.provide(engines("engines-renumbering"))),
);

// A write already under way when "Trotzdem abmelden" lands commits while sign-out stops the
// engine. It finishes first and counts, rather than being deleted unasked.
it.effect("refuses to sign out when a change commits while it stops the engine", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;
    const before = yield* shown;

    // Starts at once, so it holds the engine's writes before sign-out asks for them.
    const saving = yield* Effect.forkChild(nameLena(sync), { startImmediately: true });

    const refused = yield* Effect.flip(engines.forget("lena", Option.some(before), erase("lena")));
    const saved = yield* Fiber.await(saving);
    const still = yield* unsentOf("lena");

    assert.deepStrictEqual(
      { refused: refused._tag, saved: Exit.isSuccess(saved), waiting: still.waiting },
      { refused: "AccountEngine.MoreUnsent", saved: true, waiting: 1 },
    );
  }).pipe(Effect.provide(engines("engines-committing"))),
);

// A screen on its way out still holds the engine and writes after sign-out took it. The write fails
// at once, rather than waiting on a closed database or landing in one.
it.effect("fails a write that reaches the engine after sign-out stopped it", () =>
  Effect.gen(function* () {
    const engines = yield* AccountEngine.Engines;
    const sync = yield* lenasEngine;

    yield* engines.forget("lena", Option.some(yield* shown), erase("lena"));

    const profile = { notebook, displayName: lena, adult: false };

    for (const write of [
      Effect.asVoid(nameLena(sync)),
      Effect.asVoid(sync.mutateAll([SyncClient.call(NotebookProfile.set, profile)])),
    ]) {
      const late = yield* Effect.exit(write);

      assert.isTrue(
        Exit.findDefect(late).pipe(
          Result.map(isSignedOut),
          Result.getOrElse(() => false),
        ),
      );
    }
  }).pipe(Effect.provide(engines("engines-late-write"))),
);

// The engine dies on a photo no row names, so one that never reached it goes unnoticed.
it.effect("hands a write's photos on to the engine", () =>
  Effect.gen(function* () {
    const sync = yield* lenasEngine;
    const photo = yield* Effect.provide(SealedBlob.seal(new Uint8Array(4)), CryptoSuite.layer);
    const profile = { notebook, displayName: lena, adult: false };

    const written = yield* Effect.exit(
      sync.mutate(NotebookProfile.set, profile, { blobs: [photo] }),
    );

    assert.isTrue(Exit.isFailure(written));
  }).pipe(Effect.provide(engines("engines-photo"))),
);

// Past the note, a sign-out that stopped halfway keeps the account's engine off, even with its
// session still there: a new engine would write to a database the next start deletes.
it.effect("keeps the engine off once a sign-out began, until it finishes", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;

    yield* sessions.signedIn(signedIn("lena"), false);
    yield* engines.context("lena");

    yield* Effect.exit(
      engines.forget(
        "lena",
        Option.none(),
        Forgetting.end("lena", () => Effect.die("the app ended"), sessions.forget),
      ),
    );

    const refused = yield* Effect.flip(engines.context("lena"));

    assert.isTrue(Option.isSome(yield* sessions.current), "the session stayed");
    assert.strictEqual(refused._tag, "AccountEngine.SignedOut");

    yield* engines.keep(sessions.forget);
  }).pipe(Effect.provide(engines("engines-halfway"))),
);

// "Mit der Notfallkarte" is storing the root key when "Trotzdem abmelden" lands. Sign-out waits for
// the unlock, then deletes the key with everything else, so no key outlives the sign-out.
it.effect("signs out after an unlock under way and leaves no root key", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const hold = yield* Tamper;
    const store = yield* Keychain.Store;

    yield* sessions.signedIn(signedIn("lena"), false);
    const engine = yield* engines.context("lena");

    const keys = yield* AccountKey.derive(
      Redacted.make(crypto.getRandomValues(new Uint8Array(32))),
      "lena",
      0,
    ).pipe(Effect.provide(CryptoSuite.layer));

    const unlocking = yield* Effect.forkChild(
      Context.get(engine, SyncClient.Service).unlock(keys, []),
    );

    yield* Deferred.await(hold.reached);
    const leaving = yield* Effect.forkChild(engines.forget("lena", Option.none(), erase("lena")));

    yield* Deferred.succeed(hold.release, undefined);
    yield* Fiber.await(unlocking);
    yield* Fiber.join(leaving);

    const rootKey = yield* store.get(
      `secret.${Names.secrets(new URL(window.location.origin), "engines-unlocking", "lena")}.root-key`,
    );

    assert.isTrue(Option.isNone(rootKey), "no root key after sign-out");
  }).pipe(Effect.provide(tamperedEngines("engines-unlocking"))),
);

// The last step of a sign-out failed once and waits to try again when Lena signs in again. Her new
// session waits for the sign-out, so the retry deletes the old session's data and not the new one.
// Live: the retry's real backoff gives a sign-in that didn't wait the time to finish first.
it.live("keeps a new session only after a sign-out that retries has ended", () =>
  Effect.gen(function* () {
    const sessions = yield* SessionStore.Service;
    const engines = yield* AccountEngine.Engines;
    const failedOnce = yield* Deferred.make<void>();
    const first = yield* Ref.make(true);

    yield* sessions.signedIn(signedIn("lena"), false);
    yield* engines.context("lena");

    const signedOut = Ref.getAndSet(first, false).pipe(
      Effect.flatMap((isFirst) =>
        isFirst
          ? Effect.andThen(
              Deferred.succeed(failedOnce, undefined),
              Effect.fail(Keychain.Unavailable.make({ operation: "remove", cause: "locked" })),
            )
          : Effect.void,
      ),
      Effect.andThen(sessions.forget),
    );

    const leaving = yield* Effect.forkChild(
      engines.forget("lena", Option.none(), Layers.endSignOut("lena", signedOut)),
    );

    yield* Deferred.await(failedOnce);

    const again = { ...signedIn("lena"), token: Redacted.make("token-again") };
    const signingIn = yield* Effect.forkChild(engines.keep(sessions.signedIn(again, false)));

    yield* Fiber.join(leaving);
    yield* Fiber.join(signingIn);

    const engine = yield* engines.context("lena");
    const sql = Context.get(engine, SqlClient.SqlClient);

    yield* sql`insert into sync_space (id, kind, role, version) values ('nb-again', 'notebook', 'owner', 1)`;
    const spaces = yield* sql<{ readonly id: string }>`select id from sync_space`;

    assert.deepStrictEqual(
      {
        token: Option.map(
          Option.flatMap(yield* sessions.current, (signed) => signed.token),
          Redacted.value,
        ),
        spaces: spaces.map((row) => row.id),
      },
      { token: Option.some("token-again"), spaces: ["nb-again"] },
    );
  }).pipe(Effect.provide(engines("engines-again"))),
);

/** `engines`, on a keychain that tells `opening` when a database first asks for its key. */
const watchedEngines = (device: string, opening: Deferred.Deferred<void>) =>
  AccountEngine.engines.pipe(
    Layer.provideMerge(SessionStore.layer),
    Layer.provideMerge(
      Layer.effect(Keychain.Store)(
        Effect.map(Keychain.Store, (store) =>
          Keychain.Store.of({
            ...store,
            get: (name) =>
              name.startsWith("database.")
                ? Effect.andThen(Deferred.succeed(opening, undefined), store.get(name))
                : store.get(name),
          }),
        ),
      ),
    ),
    Layer.provideMerge(Layers.device({ name: device })),
  );

// The first screen after a sign-in asks for the account's engine, which is under way by then. No
// screen asks here, so only the kept session can start it. Live: an engine that never starts would
// leave the wait to its timeout.
it.live("starts the account's engine once a new session is kept", () =>
  Effect.gen(function* () {
    const opening = yield* Deferred.make<void>();

    const started = yield* Effect.gen(function* () {
      const sessions = yield* SessionStore.Service;
      const engines = yield* AccountEngine.Engines;

      yield* engines.keep(sessions.signedIn(signedIn("lena"), false));
      const opened = yield* Effect.timeoutOption(Deferred.await(opening), "10 seconds");

      yield* engines.forget("lena", Option.none(), erase("lena"));

      return Option.isSome(opened);
    }).pipe(Effect.provide(watchedEngines("engines-kept", opening)));

    assert.isTrue(started);
  }),
);
