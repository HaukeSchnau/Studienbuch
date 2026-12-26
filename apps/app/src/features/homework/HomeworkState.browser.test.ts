import { assert, it, vi } from "@effect/vitest";
import { CivilTime, Course, Homework, type Lesson, Notebook, type Timetable } from "@stu/core";
import { RefusalText } from "@stu/domain-ui/refusal/RefusalText";
import { Refusal } from "@stu/sync";
import { type Outbox, SyncClient } from "@stu/sync/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { RefusalsState } from "../refusals/RefusalsState.ts";
import type { HomeworkInput } from "./HomeworkInput.ts";
import { HomeworkState } from "./HomeworkState.ts";

// Browser tests only because HomeworkState's engine imports need a browser: what they test isn't
// tied to one.

const notebook = Notebook.Id.make("nb-lena");
const dueOn = Schema.decodeSync(CivilTime.PlainDate)("2026-11-20");

// The args as the outbox stores them: encoded by the mutator's own JSON codec.
const encodeCreate = Schema.encodeSync(Homework.create.args);
const encodeNotMember = Schema.encodeSync(Refusal.NotMember);

/** What a device held before its notebook locked: one homework and one refused new one. */
const held: HomeworkState.Reading = {
  notebook,
  homework: [
    {
      id: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
      title: "Vokabeln lernen",
      description: "Unit 4",
      dueOn,
      course: "MA23",
      courseId: "c-1",
      subject: Option.none(),
      photos: [],
      waiting: true,
    },
  ],
  ever: true,
  refusals: [
    {
      clientId: "client-old",
      mutationId: 7,
      name: Homework.create.name,
      version: 1,
      args: encodeCreate({
        notebook,
        id: Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff"),
        courseId: Course.Id.make("c-1"),
        title: Schema.decodeSync(Homework.Title)("Referat vorbereiten"),
        dueOn,
      }),
      at: 0,
      reason: encodeNotMember(Refusal.NotMember.make({ space: notebook })),
    },
  ],
  replaced: [
    {
      key: {
        space: notebook,
        table: Homework.Row.name,
        id: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
        part: ["description"],
        at: 0,
      },
      row: {
        courseId: Course.Id.make("c-1"),
        title: Schema.decodeSync(Homework.Title)("Vokabeln lernen"),
        description: Schema.decodeSync(Homework.Description)("Unit 5, vom Laptop"),
        dueOn,
      },
    },
  ],
  replacedAnywhere: [
    {
      space: notebook,
      table: Homework.Row.name,
      id: "1b4e28ba-2fa1-41d2-883f-0016d3cca427",
      part: ["description"],
      at: 0,
      row: { description: "Unit 5, vom Laptop" },
    },
  ],
  terms: [],
  enrollments: [],
  carried: [],
  courses: new Map(),
};

it("a locked notebook shows no homework text, and its cards return with the key", () => {
  const titles = ["Vokabeln lernen", "Unit 4", "Referat vorbereiten", "Unit 5"];
  const locked = JSON.stringify(HomeworkState.shown(held, { readable: false, disconnected: true }));
  const unlocked = HomeworkState.shown(held, { readable: true, disconnected: true });

  for (const title of titles) assert.notInclude(locked, title);
  assert.deepStrictEqual(unlocked.refusals, held.refusals);
  assert.deepStrictEqual(unlocked.replaced, held.replaced);
  assert.deepStrictEqual(unlocked.homework, held.homework);
});

it("a box shows what was last asked of it until a read holds that change", () => {
  const [open] = held.homework;
  assert.isDefined(open);

  const done = { ...open, doneOn: dueOn };
  const toggle = (doneOn: CivilTime.PlainDate | undefined) => ({ notebook, id: open.id, doneOn });

  /** The day the box shows when a read that holds the device's changes up to `last` says `row`. */
  const shows = (change: HomeworkState.Asked, row: HomeworkState.Stored, last: number) =>
    HomeworkState.withAsked([row], new Map([[open.id, change]]), { clientId: "a", last }).map(
      (each) => each.doneOn,
    )[0];

  const undo = HomeworkState.Asked.Writing({ toggle: toggle(undefined) });

  const undone = HomeworkState.Asked.Written({
    toggle: toggle(undefined),
    change: { clientId: "a", last: 8 },
  });

  // Change 7 ticked the box and change 8 is "Rückgängig". A read of 7 may land at any time.
  assert.deepStrictEqual([shows(undo, open, 6), shows(undo, done, 7)], [undefined, undefined]);
  assert.deepStrictEqual([shows(undone, open, 6), shows(undone, done, 7)], [undefined, undefined]);
  // From the read that holds 8 on, the row itself counts, such as another device's tick after it.
  assert.deepStrictEqual([shows(undone, open, 8), shows(undone, done, 8)], [undefined, dueOn]);
});

it("homework due today has the time of its first lesson that takes place", () => {
  const [row] = held.homework;
  assert.isDefined(row);

  const lesson = (hour: number, status: Lesson.Status, date = dueOn): Timetable.Timed => ({
    courseId: Course.Id.make("c-1"),
    date,
    start: hour * 3_600_000,
    end: (hour + 1) * 3_600_000,
    teacherIds: [],
    roomIds: [],
    status,
  });

  const times = (today: CivilTime.PlainDate, ...lessons: ReadonlyArray<Timetable.Timed>) =>
    HomeworkState.withTimes([row], { lessons, closures: [], coveredUntil: undefined }, today).map(
      (each) => each.dueAt,
    )[0];

  assert.deepStrictEqual(
    [
      times(dueOn, lesson(13, "Regular"), lesson(8, "Cancelled"), lesson(10, "Changed")),
      times(dueOn, lesson(8, "Cancelled")),
      times(dueOn, lesson(8, "Regular", CivilTime.addDays(dueOn, 1))),
      // Only today's: the row names another day by its weekday alone.
      times(CivilTime.addDays(dueOn, -1), lesson(8, "Regular")),
    ],
    [10 * 3_600_000, undefined, undefined, undefined],
  );
});

it("a list knows of no homework, not even that there is none, before it is read or while locked", () => {
  const screen = (readable: boolean, reading: Option.Option<HomeworkState.Reading>) =>
    HomeworkState.known({
      readable,
      reading,
      today: dueOn,
      locked: !readable,
      offline: Option.none(),
      disconnected: false,
      updateRequired: Option.none(),
    });

  assert.isUndefined(screen(true, Option.none()));
  assert.isUndefined(screen(false, Option.some(held)));
  assert.deepStrictEqual(screen(true, Option.some(held)), held.homework);
});

/** Signs `accountId` in on a public computer, so its engine keeps everything in memory. */
const signedIn = (accountId: string) =>
  Effect.flatMap(SessionStore.Service, (store) =>
    store.signedIn({ accountId, token: Redacted.make(`token-${accountId}`), demo: false }, true),
  );

/**
 * A fresh account on this device whose engine stays offline. Until it holds a notebook, the device
 * refuses every tick and delete itself.
 */
const offlineAccount = (accountId: string) =>
  Effect.gen(function* () {
    const registry = AtomRegistry.make();
    yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

    const result = <A, E>(atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>) =>
      AtomRegistry.getResult(registry, atom, { suspendOnWaiting: true });

    yield* result(Atom.runtime(AccountEngine.device).atom(signedIn(accountId)));

    const engine = Atom.runtime(AccountEngine.app(accountId));
    yield* result(engine.atom(Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true))));

    return { registry, result };
  });

/** Like `offlineAccount`, with Lena's notebook as a pull leaves it, so the device writes to it. */
const notebookAccount = (accountId: string) =>
  Effect.gen(function* () {
    const account = yield* offlineAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));

    yield* account.result(
      engine.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`insert into sync_space (id, kind, role, version) values (${notebook}, 'notebook', 'owner', 1)`;
          yield* sql`insert into base_row (space, tbl, id, version, data) values (${notebook}, 'Notebook', ${notebook}, 1, '{"schoolId":"demo"}')`;
        }),
      ),
    );

    return account;
  });

/** What `useIsOpen` answers once the sheet has gone. */
const gone = () => false;

const homeworkA = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
const homeworkB = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";

/** What the page showed of a homework when it asked whether to delete it. */
const seen = { title: "Gedicht lernen", description: undefined, photos: [] };
const deletedElsewhere = "0b5c1f5e-52f0-4d3b-9a55-7c1d0f7f3c11";

/** The refused commands the engine keeps, as each card's name and arguments. */
const refusedBy = (accountId: string) =>
  Atom.runtime(AccountEngine.app(accountId)).atom(
    Effect.map(SyncClient.refusals.run(), (all) =>
      all.map((each) => ({ name: each.name, key: RefusalsState.cardOf(each), each })),
    ),
  );

// A row has no form to show a refusal in, so each keeps its card. A second tap on the same homework
// says all the first one did, so it takes that card over.
it.effect(
  "ticks and deletes the device refuses each keep one card, and those dismissed together all go",
  () =>
    Effect.gen(function* () {
      const accountId = "refusals-together";
      const { registry, result } = yield* offlineAccount(accountId);
      const setDone = HomeworkState.setDone(accountId);
      const remove = HomeworkState.remove(accountId);

      registry.set(setDone, { notebook, id: homeworkA, doneOn: dueOn });
      registry.set(remove, { notebook, id: homeworkB, seen });
      yield* Effect.all([result(setDone), result(remove)], { concurrency: "unbounded" });
      registry.set(setDone, { notebook, id: homeworkA, doneOn: undefined });
      yield* result(setDone);

      const refused = yield* result(refusedBy(accountId));

      assert.deepStrictEqual(refused.map(({ name }) => name).sort(), [
        Homework.delete.name,
        Homework.setDone.name,
      ]);
      assert.deepInclude(refused.find(({ name }) => name === Homework.setDone.name)?.each.args, {
        doneOn: null,
      });

      const dismiss = RefusalsState.dismiss(accountId);

      for (const { each } of refused) registry.set(dismiss, [each]);
      yield* result(dismiss);

      assert.deepStrictEqual(yield* result(refusedBy(accountId)), []);
    }),
);

it.effect(
  "a homework marked done can be undone until the next change, and a refused tick can't",
  () =>
    Effect.gen(function* () {
      const accountId = "undo";
      const { registry, result } = yield* notebookAccount(accountId);
      const undoable = HomeworkState.undoable(accountId);
      const setDone = HomeworkState.setDone(accountId);
      const save = HomeworkState.save(accountId);

      registry.mount(undoable);

      for (const id of [homeworkA, homeworkB]) {
        registry.set(save, {
          open: () => true,
          draft: id,
          save: HomeworkState.Save.Create({ notebook, id, valid, touched: {} }),
        });
        yield* result(save);
      }

      const offered = () => Option.getOrUndefined(registry.get(undoable))?.id;

      const toggle = Effect.fnUntraced(function* (id: string, done: boolean) {
        registry.set(setDone, { notebook, id, doneOn: done ? dueOn : undefined });
        yield* Effect.exit(result(setDone));

        return offered();
      });

      assert.deepStrictEqual(
        [
          yield* toggle(homeworkA, true),
          yield* toggle(homeworkB, true),
          yield* toggle(homeworkB, false),
          yield* toggle(deletedElsewhere, true),
        ],
        [homeworkA, homeworkB, undefined, undefined],
      );
    }),
);

// Sign-out stops the account's engine and deletes its database; a public computer's account lives
// in memory, so stopping its engine is all of that. Signing in again opens a fresh one.
it.effect("signing in again after a sign-out shows no refusal from before, and no error", () =>
  Effect.gen(function* () {
    const accountId = "refusals-sign-out";
    const { registry, result } = yield* offlineAccount(accountId);

    const setDone = HomeworkState.setDone(accountId);
    registry.set(setDone, { notebook, id: homeworkA, doneOn: dueOn });
    yield* result(setDone);

    assert.lengthOf(yield* result(refusedBy(accountId)), 1);

    yield* result(
      Atom.runtime(AccountEngine.device).atom(
        Effect.flatMap(SessionStore.Service, (store) =>
          Effect.andThen(
            AccountEngine.forget(accountId, Option.none(), store.forget),
            signedIn(accountId),
          ),
        ),
      ),
    );

    assert.deepStrictEqual(yield* result(refusedBy(accountId)), []);
  }),
);

// A school in New York, on a device whose clock reads Saturday 04:00 in Berlin: Friday 22:00 at the
// school. Until the device has read the School row, it doesn't know the school's day.
it.effect("today is the school's day from its first value, in the zone of its row", () =>
  Effect.gen(function* () {
    // Without fake timers, this fakes only `Date`, which the device's clock reads.
    vi.setSystemTime("2026-11-28T03:00:00Z");
    yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

    const accountId = "today-school-zone";
    const { registry, result } = yield* offlineAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));
    registry.mount(engine);

    yield* result(
      engine.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into sync_space (id, kind, role, version) values
              ('nb-lena', 'notebook', 'owner', 1), ('ny', 'school', 'reader', 1)
          `;

          yield* sql`
            insert into base_row (space, tbl, id, version, data) values
              ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"ny"}'),
              ('ny', 'School', 'ny', 1, '{"name":"Demo","timeZone":"America/New_York"}')
          `;
        }),
      ),
    );

    const screen = HomeworkState.screen(accountId);
    const days: Array<string> = [];

    registry.subscribe(
      screen,
      (value) => {
        for (const each of Option.toArray(value)) days.push(CivilTime.format(each.today));
      },
      { immediate: true },
    );

    yield* AtomRegistry.toStream(registry, screen).pipe(
      Stream.filter((value) => Option.exists(value, (each) => Option.isSome(each.reading))),
      Stream.runHead,
    );

    assert.deepStrictEqual([...new Set(days)], ["2026-11-27"]);
  }),
);

// A tick another device's delete made fail can't be retried, and the homework is gone for good.
it.effect("a delete that works lets the homework's refused tick go too", () =>
  Effect.gen(function* () {
    const accountId = "delete-after-tick";
    const { registry, result } = yield* notebookAccount(accountId);
    const setDone = HomeworkState.setDone(accountId);
    const remove = HomeworkState.remove(accountId);

    registry.set(setDone, { notebook, id: homeworkA, doneOn: dueOn });
    yield* result(setDone);

    assert.lengthOf(yield* result(refusedBy(accountId)), 1);

    registry.set(remove, { notebook, id: homeworkA, seen });
    yield* result(remove);

    assert.deepStrictEqual(yield* result(refusedBy(accountId)), []);
  }),
);

// A deleted homework leaves no row to read, and the page would greet the student as on the first day.
it.effect("the device remembers that there was homework once all of it is deleted", () =>
  Effect.gen(function* () {
    const accountId = "remembers-homework";
    const { registry, result } = yield* notebookAccount(accountId);
    const reading = HomeworkState.reading(accountId);
    const save = HomeworkState.save(accountId);
    const remove = HomeworkState.remove(accountId);

    // The screen, which writes the note.
    registry.mount(HomeworkState.screen(accountId));
    registry.mount(reading);

    /** Whether there ever was homework, once the device holds `count`. */
    const ever = (count: number) =>
      AtomRegistry.toStream(registry, reading).pipe(
        Stream.map((now) => AsyncResult.value(now).pipe(Option.flatten)),
        Stream.filter(Option.exists(({ homework }) => homework.length === count)),
        Stream.map(Option.exists((held) => held.ever)),
        Stream.runHead,
      );

    assert.deepStrictEqual(yield* ever(0), Option.some(false));

    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({ notebook, id: homeworkA, valid, touched: {} }),
    });
    yield* result(save);
    assert.deepStrictEqual(yield* ever(1), Option.some(true));

    registry.set(remove, { notebook, id: homeworkA, seen });
    yield* result(remove);
    assert.deepStrictEqual(yield* ever(0), Option.some(true));
  }),
);

const strophe = Schema.decodeSync(Homework.Description)("Strophe 1");

const valid: HomeworkInput.Valid = {
  courseId: Course.Id.make("c-1"),
  title: Schema.decodeSync(Homework.Title)("Gedicht lernen"),
  description: undefined,
  dueOn,
};

// The sheet stays editable while a save runs; what the student types meanwhile stays, alone.
it.effect("a save keeps only what was typed after its press, in the add sheet and in an edit", () =>
  Effect.gen(function* () {
    const accountId = "save-typed-after";
    const { registry, result } = yield* notebookAccount(accountId);
    const save = HomeworkState.save(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const editing = HomeworkState.draft({ accountId, key: homeworkA });
    const leave = [registry.mount(save), registry.mount(adding)];

    yield* result(adding);

    const typedAtAdd = { courseId: "c-1", title: "Gedicht lernen", dueOn };
    registry.set(adding, typedAtAdd);
    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({ notebook, id: homeworkA, valid, touched: typedAtAdd }),
    });
    registry.set(adding, { ...typedAtAdd, description: "Strophe 1" });

    assert.deepStrictEqual(yield* result(save), HomeworkState.Saved.Moved({ id: homeworkA }));
    // The edit sheet opens after the move, and reads its draft then.
    leave.push(registry.mount(editing));
    const typedAtEdit = { description: "Strophe 1", base: { description: "" } };
    assert.deepStrictEqual(yield* result(editing), typedAtEdit);

    registry.set(save, {
      open: () => true,
      draft: homeworkA,
      save: HomeworkState.Save.Update({
        notebook,
        id: homeworkA,
        valid: { ...valid, description: strophe },
        current: { ...valid, description: undefined },
        touched: typedAtEdit,
      }),
    });
    registry.set(editing, {
      ...typedAtEdit,
      title: "Gedicht auswendig lernen",
      base: { ...typedAtEdit.base, title: "Gedicht lernen" },
    });

    assert.deepStrictEqual(yield* result(save), HomeworkState.Saved.Kept());
    assert.deepStrictEqual(yield* result(editing), {
      title: "Gedicht auswendig lernen",
      base: { title: "Gedicht lernen" },
    });

    for (const each of leave) each();
  }),
);

// The sheet can be swiped away right after the press. Saved without its draft going, the homework would
// stand in the next sheet again.
it.effect("a save whose sheet closes at once still saves, and its draft goes", () =>
  Effect.gen(function* () {
    const accountId = "save-closed";
    const { registry, result } = yield* notebookAccount(accountId);
    const save = HomeworkState.save(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const reading = HomeworkState.reading(accountId);
    const sheet = [registry.mount(save), registry.mount(adding)];
    const list = registry.mount(reading);

    yield* result(adding);

    const touched = { courseId: "c-1", title: "Gedicht lernen", dueOn };
    registry.set(adding, touched);
    registry.set(save, {
      open: gone,
      draft: "new",
      save: HomeworkState.Save.Create({ notebook, id: homeworkA, valid, touched }),
    });
    registry.set(save, Atom.Reset);

    for (const leave of sheet) leave();

    const saved = yield* AtomRegistry.toStreamResult(registry, reading).pipe(
      Stream.filter(Option.exists(({ homework }) => homework.length > 0)),
      Stream.runHead,
    );

    assert.isTrue(Option.isSome(saved));

    const again = registry.mount(adding);

    const emptied = yield* AtomRegistry.toStreamResult(registry, adding).pipe(
      Stream.filter((draft) => Object.keys(draft).length === 0),
      Stream.runHead,
    );

    assert.isTrue(Option.isSome(emptied));
    again();
    list();
  }),
);

const encodeUpdate = Schema.encodeSync(Homework.update.args);
const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
const encodeBadEnvelope = Schema.encodeSync(Refusal.BadEnvelope);

// The card offers a retry while the homework is on the device; another device may delete it before
// the tap lands.
it.effect("a retry refused again fails with the new reason, and its card stays", () =>
  Effect.gen(function* () {
    const accountId = "retry-refused-again";
    const { registry, result } = yield* notebookAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));
    const id = Homework.Id.make(homeworkA);

    const rejected: Outbox.Rejected = {
      clientId: "client-old",
      mutationId: 7,
      name: Homework.update.name,
      version: 1,
      args: encodeUpdate({ notebook, id, title: valid.title }),
      at: 0,
      reason: encodeBadEnvelope(Refusal.BadEnvelope.make({ space: notebook, id })),
    };

    yield* result(
      engine.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`
            insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
            values (${rejected.clientId}, ${rejected.mutationId}, ${rejected.name}, 1,
              ${json(rejected.args)}, 0, ${json(rejected.reason)})
          `;
        }),
      ),
    );

    const retry = RefusalsState.retry({ accountId, card: "card" });
    const leave = registry.mount(retry);

    registry.set(retry, { refused: rejected, hanging: [] });
    const failed = yield* Effect.flip(result(retry));

    assert.deepStrictEqual(failed, RefusalsState.RetryFailed.make({ reason: "Homework.NotFound" }));
    assert.lengthOf(yield* result(engine.atom(SyncClient.refusals.run())), 1);
    leave();
  }),
);

// A write goes on once its form has gone, so several can be under way. The last one typed stays, and
// one that "Abbrechen" follows doesn't come back.
it.effect("quick typing ends in the last text, and a dropped draft stays dropped", () =>
  Effect.gen(function* () {
    const accountId = "typed-quickly";
    const { registry, result } = yield* notebookAccount(accountId);

    const store = Atom.runtime(
      KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId))),
    );

    const draft = HomeworkState.draft({ accountId, key: homeworkA });
    const discard = HomeworkState.discard(accountId);

    const stored = Effect.suspend(() =>
      result(
        store.atom(
          Effect.flatMap(KeyValueStore.KeyValueStore, (each) =>
            each.get(`homework-touched-${homeworkA}`),
          ),
        ),
      ),
    );

    registry.mount(draft);
    yield* result(draft);

    for (let typed = 1; typed <= 30; typed++) {
      registry.set(draft, { title: "Aufsatz".padEnd(7 + typed, "!") });
    }

    const last = yield* stored;

    registry.set(draft, { title: "Weg damit" });
    registry.set(discard, homeworkA);
    yield* result(discard);

    assert.include(last, "!".repeat(30));
    assert.notInclude((yield* stored) ?? "", "Weg damit");
  }),
);

// The list shows the homework once it is saved, while the store still drops the draft. What the
// student types from then on is a new draft, not the one that goes.
it.effect("text typed while a save drops its draft stays", () =>
  Effect.gen(function* () {
    const accountId = "typed-while-dropped";
    const { registry, result } = yield* notebookAccount(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const reading = HomeworkState.reading(accountId);
    const save = HomeworkState.save(accountId);
    const touched = { title: "Gedicht lernen" };
    const later = { title: "Gedicht lernen, Strophe 2" };

    registry.mount(reading);
    registry.mount(adding);
    registry.mount(save);
    yield* result(adding);
    // A stream that keeps reading, so its first value is enough.
    yield* AtomRegistry.getResult(registry, reading);
    registry.set(adding, touched);

    let typed = false;

    registry.subscribe(reading, (now) => {
      const saved = AsyncResult.value(now).pipe(
        Option.flatten,
        Option.exists((held) => held.homework.some((each) => each.id === homeworkA)),
      );

      if (typed || !saved) return;
      typed = true;
      registry.set(adding, later);
    });

    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({
        notebook,
        id: homeworkA,
        valid: {
          courseId: Course.Id.make("c-1"),
          title: Homework.Title.make("Gedicht lernen"),
          description: undefined,
          dueOn,
        },
        touched,
      }),
    });
    yield* result(save);

    assert.isTrue(typed);
    assert.deepStrictEqual(yield* result(adding), later);

    // And on the disk, for after a restart.
    const store = Atom.runtime(
      KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId))),
    );

    const stored = yield* result(
      store.atom(
        Effect.flatMap(KeyValueStore.KeyValueStore, (each) => each.get("homework-touched-new")),
      ),
    );

    assert.include(stored, later.title);
  }),
);

// A long pull holds the database. The write waits for it, and so does the read of a sheet opened
// again meanwhile, behind the write.
it.effect("a sheet opened again while the database is busy has what was typed", () =>
  Effect.gen(function* () {
    const accountId = "typed-while-busy";
    const { registry, result } = yield* notebookAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));
    const draft = HomeworkState.draft({ accountId, key: homeworkA });
    const holding = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();

    const pull = engine.atom(
      Effect.flatMap(SqlClient.SqlClient, (sql) =>
        sql.withTransaction(
          Effect.andThen(Deferred.succeed(holding, undefined), Deferred.await(release)),
        ),
      ),
    );

    const close = registry.mount(draft);
    yield* result(draft);
    registry.mount(pull);
    yield* Deferred.await(holding);

    registry.set(draft, { title: "Aufsatz" });
    close();
    yield* Effect.promise(() => vi.waitFor(() => assert.isFalse(registry.getNodes().has(draft))));
    registry.mount(draft);
    yield* Deferred.succeed(release, undefined);

    assert.deepStrictEqual(yield* result(draft), { title: "Aufsatz" });
  }),
);

// The new homework's edit sheet opens with what was typed during the save, also with what came while
// the draft moved there.
it.effect("text typed while a save moves the draft goes along", () =>
  Effect.gen(function* () {
    const accountId = "typed-while-moved";
    const { registry, result } = yield* notebookAccount(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const reading = HomeworkState.reading(accountId);
    const save = HomeworkState.save(accountId);
    const touched = { title: "Gedicht lernen" };

    registry.mount(reading);
    registry.mount(adding);
    registry.mount(save);
    yield* result(adding);
    // A stream that keeps reading, so its first value is enough.
    yield* AtomRegistry.getResult(registry, reading);
    registry.set(adding, touched);

    let typed = false;

    registry.subscribe(reading, (now) => {
      const saved = AsyncResult.value(now).pipe(
        Option.flatten,
        Option.exists((held) => held.homework.some((each) => each.id === homeworkA)),
      );

      if (typed || !saved) return;
      typed = true;
      registry.set(adding, { ...touched, description: "Strophe 1 und 2" });
    });

    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({
        notebook,
        id: homeworkA,
        valid: {
          courseId: Course.Id.make("c-1"),
          title: Homework.Title.make("Gedicht lernen"),
          description: undefined,
          dueOn,
        },
        touched,
      }),
    });
    registry.set(adding, { ...touched, description: "Strophe 1" });
    yield* result(save);

    const editing = HomeworkState.draft({ accountId, key: homeworkA });
    registry.mount(editing);

    assert.isTrue(typed);
    assert.strictEqual((yield* result(editing)).description, "Strophe 1 und 2");
    assert.deepStrictEqual(yield* result(adding), {});
  }),
);

it.effect("a draft the new homework's edit can't take stays in the add sheet", () =>
  Effect.gen(function* () {
    const accountId = "move-refused";
    const { registry, result } = yield* notebookAccount(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const save = HomeworkState.save(accountId);
    const touched = { title: "Referat vorbereiten" };

    registry.mount(adding);
    registry.mount(save);
    yield* result(adding);

    // As a full disk does, for the new homework's draft alone.
    yield* result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) =>
            sql`create trigger full before insert on effect_key_value_store when new.id like ${sql.literal(`'%${homeworkA}'`)} begin select raise(abort, 'full'); end`,
        ),
      ),
    );

    registry.set(adding, touched);
    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({
        notebook,
        id: homeworkA,
        valid: {
          courseId: Course.Id.make("c-1"),
          title: Homework.Title.make("Referat vorbereiten"),
          description: undefined,
          dueOn,
        },
        touched,
      }),
    });

    const typed = { ...touched, description: "Folien bis Freitag" };

    registry.set(adding, typed);
    yield* result(save);

    assert.deepStrictEqual(yield* result(adding), typed);
  }),
);

// Until the save answers, the add sheet stays open with its fields emptied, and what the student
// types there doesn't reach the new homework's edit.
it.effect("a save that moved the draft answers without waiting for the old one to go", () =>
  Effect.gen(function* () {
    const accountId = "moved-while-busy";
    const { registry, result } = yield* notebookAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const save = HomeworkState.save(accountId);
    const release = yield* Deferred.make<void>();
    const touched = { title: "Gedicht lernen" };
    const typed = { ...touched, description: "Strophe 1" };

    const pull = engine.atom(
      Effect.flatMap(SqlClient.SqlClient, (sql) => sql.withTransaction(Deferred.await(release))),
    );

    registry.mount(engine);
    registry.mount(adding);
    registry.mount(save);
    yield* result(adding);
    registry.set(adding, touched);
    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({
        notebook,
        id: homeworkA,
        valid: {
          courseId: Course.Id.make("c-1"),
          title: Homework.Title.make("Gedicht lernen"),
          description: undefined,
          dueOn,
        },
        touched,
      }),
    });
    registry.set(adding, typed);
    // The store is asked right after the sheet empties, so the pull gets the database first.
    registry.subscribe(adding, (now) => {
      if (Object.keys(AsyncResult.getOrElse(now, () => typed)).length === 0) registry.mount(pull);
    });

    assert.deepStrictEqual(yield* result(save), HomeworkState.Saved.Moved({ id: homeworkA }));
    assert.isTrue(registry.getNodes().has(pull));
    yield* Deferred.succeed(release, undefined);
  }),
);

// The save never left the phone, so the sentence over the sheet's button may not blame the server.
it.effect("a save this device's full storage refuses says so, and queues nothing", () =>
  Effect.gen(function* () {
    const accountId = "full-storage";
    const { registry, result } = yield* notebookAccount(accountId);
    const engine = Atom.runtime(AccountEngine.app(accountId));

    yield* result(
      engine.atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            create trigger full before insert on sync_outbox
            begin select raise(abort, 'database or disk is full'); end
          `,
        ),
      ),
    );

    const save = HomeworkState.save(accountId);
    const title = Homework.Title.make("Referat vorbereiten");

    registry.set(save, {
      open: () => true,
      draft: "new",
      save: HomeworkState.Save.Create({
        notebook,
        id: homeworkA,
        valid: { courseId: Course.Id.make("c-1"), title, description: undefined, dueOn },
        touched: { title },
      }),
    });

    const refused = yield* Effect.flip(result(save));
    const waiting = yield* result(engine.atom(SyncClient.pending.run()));

    assert.deepStrictEqual(waiting, []);
    assert.isTrue(isUnsaved(refused));

    if (isUnsaved(refused)) {
      assert.include(RefusalText.sentence({ _tag: refused.reason }), "Dieses Gerät konnte");
    }
  }),
);

const isUnsaved = Schema.is(HomeworkState.Unsaved);

// Another device deleted the homework under its open edit, which closed with the press: only the
// refused change's card can still tell the student.
it.effect("homework.update refused after its screen closed keeps its reason", () =>
  Effect.gen(function* () {
    const accountId = "homework-refused-closed";

    const { registry, pressAndClose, refused, waiting } = yield* AccountEngineTesting.offline(
      accountId,
      [],
    );

    registry.mount(HomeworkState.reading(accountId));
    yield* AtomRegistry.getResult(registry, HomeworkState.reading(accountId));

    pressAndClose(HomeworkState.save(accountId), {
      open: gone,
      draft: homeworkA,
      save: HomeworkState.Save.Update({
        notebook,
        id: homeworkA,
        valid,
        current: { courseId: "c-1", title: "Vokabeln", description: undefined, dueOn },
        touched: { title: valid.title },
      }),
    });

    assert.deepStrictEqual(yield* refused, [[Homework.update.name, "Homework.NotFound"]]);
    assert.deepStrictEqual(yield* waiting, []);
  }).pipe(Effect.scoped),
);

// The note holds what was sent, so a draft that kept it would enter the homework twice after a retry.
// What the student typed after the press stays in the add sheet: the homework has no edit to hold it.
it.effect("a new homework refused after its sheet closed leaves only what was typed since", () =>
  Effect.gen(function* () {
    const accountId = "refused-draft";
    // No notebook on the device yet, so it refuses the homework.
    const { registry, result } = yield* offlineAccount(accountId);
    const save = HomeworkState.save(accountId);
    const adding = HomeworkState.draft({ accountId, key: "new" });
    const editing = HomeworkState.draft({ accountId, key: homeworkA });
    const sheet = [registry.mount(save), registry.mount(adding)];

    yield* result(adding);

    const touched = { courseId: "c-1", title: "Gedicht lernen", dueOn };
    registry.set(adding, touched);
    registry.set(save, {
      open: gone,
      draft: "new",
      save: HomeworkState.Save.Create({ notebook, id: homeworkA, valid, touched }),
    });
    registry.set(adding, { ...touched, description: "Strophe 1" });
    yield* result(save);

    for (const leave of sheet) leave();

    assert.deepStrictEqual(
      (yield* result(refusedBy(accountId))).map(({ name }) => name),
      [Homework.create.name],
    );
    assert.deepStrictEqual(yield* result(adding), {
      description: "Strophe 1",
      base: { description: "" },
    });
    assert.deepStrictEqual(yield* result(editing), {});
  }),
);

// The sheet of a homework deleted elsewhere turns into a notice and drops its draft, so it could
// never show the refusal. The card then holds what the student had typed.
it.effect("an edit of homework deleted meanwhile has its card, also while its sheet is open", () =>
  Effect.gen(function* () {
    const accountId = "edit-gone-open";
    const { registry, result } = yield* notebookAccount(accountId);
    const save = HomeworkState.save(accountId);
    registry.mount(save);

    registry.set(save, {
      open: () => true,
      draft: homeworkA,
      save: HomeworkState.Save.Update({
        notebook,
        id: homeworkA,
        valid: { ...valid, description: strophe },
        current: { ...valid, description: undefined },
        touched: { description: "Strophe 1" },
      }),
    });

    assert.deepStrictEqual(yield* result(save), HomeworkState.Saved.Filed());

    const [refused] = yield* result(refusedBy(accountId));

    assert.strictEqual(refused?.name, Homework.update.name);
    assert.deepInclude(refused?.each.args, { description: "Strophe 1" });
  }),
);
