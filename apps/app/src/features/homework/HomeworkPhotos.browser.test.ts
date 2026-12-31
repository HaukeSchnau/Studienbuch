import { assert, it } from "@effect/vitest";
import { CivilTime, Course, Homework, Notebook } from "@stu/core";
import { type Outbox, SyncClient } from "@stu/sync/client";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { PulledTesting } from "../../infra/runtime/PulledTesting.ts";
import { JpegTesting } from "../../infra/photos/JpegTesting.ts";
import { PhotoDrafts } from "../../infra/photos/PhotoDrafts.ts";
import { Photos } from "../../infra/photos/Photos.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { RefusalsState } from "../refusals/RefusalsState.ts";
import { HomeworkPhotos } from "./HomeworkPhotos.ts";
import { HomeworkState } from "./HomeworkState.ts";

// The engine these states run on needs a browser. The browser's own part is platform.browser.test.ts.

const notebook = Notebook.Id.make("nb-lena");
const id = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const valid = {
  courseId: Course.Id.make("c-1"),
  title: Homework.Title.make("Siehe Foto"),
  description: undefined,
  dueOn: Schema.decodeSync(CivilTime.PlainDate)("2026-11-20"),
};

const taken: Photos.Taken = { jpeg: JpegTesting.photo(2, 3), width: 16, height: 24 };

/** The sheet for a new homework of `accountId`, on a device that stays offline. */
const sheet = Effect.fnUntraced(function* (accountId: string) {
  const account = yield* AccountEngineTesting.offline(accountId, []);
  const { registry, result } = account;
  const engine = Atom.runtime(AccountEngine.app(accountId));
  const place = { draft: "new" };
  const photos = HomeworkPhotos.drafted({ accountId, draft: "new" });
  const save = HomeworkState.save(accountId);

  const run = <A, E>(effect: Effect.Effect<A, E, AccountEngine.Running>) =>
    result(engine.atom(effect));

  /** A live read's first value that `holds`. It never ends, so waiting for its end would hang. */
  const until = <A, E>(
    atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
    holds: (value: A) => boolean,
  ) =>
    AtomRegistry.toStreamResult(registry, atom).pipe(
      Stream.filter(holds),
      Stream.runHead,
      Effect.flatMap(Effect.fromOption),
    );

  const drafted = (count: number) => until(photos, (refs) => refs.length === count);

  /** A photo the sheet shows as being read, until `read` completes, and the work that puts it there. */
  const reading = Effect.fnUntraced(function* () {
    const read = yield* Deferred.make<Photos.Taken, Photos.Unreadable>();
    const put = yield* read.pipe(Deferred.await, choose, Effect.forkScoped);

    yield* AtomRegistry.toStream(registry, HomeworkPhotos.state({ accountId, place })).pipe(
      Stream.filter(({ running }) => running),
      Stream.runHead,
    );

    return [read, put] as const;
  });

  /** Chooses a photo the browser reads with `reading`. */
  const choose = (reading: Effect.Effect<Photos.Taken, Photos.Unreadable>) =>
    run(AccountEngine.inEngineScope(HomeworkPhotos.put(accountId, place, reading, registry)));

  // As its screen does. A press decides at once which photos it means, on a state that runs already.
  registry.mount(save);
  registry.mount(HomeworkState.reading(accountId));
  yield* until(HomeworkState.reading(accountId), Option.isSome);

  const press = (open: () => boolean) => {
    registry.set(save, {
      open,
      draft: "new",
      save: HomeworkState.Save.Create({ notebook, id, valid, touched: {} }),
    });
  };

  /** The homework in the list, once it holds `count` photos. */
  const entered = (count: number) =>
    until(
      HomeworkState.reading(accountId),
      Option.exists(({ homework }) => homework.some((each) => each.photos.length === count)),
    );

  const refused = Effect.suspend(() => run(SyncClient.refusals.run()));

  return {
    ...account,
    run,
    photos,
    drafted,
    save,
    choose,
    reading,
    press,
    entered,
    refused,
    accountId,
  };
});

/** The refusals and what each photo of them shows. */
const pictures = (
  { accountId, registry }: Effect.Success<ReturnType<typeof sheet>>,
  refs: ReadonlyArray<Photos.Sealed["ref"]>,
) =>
  Effect.forEach(
    refs,
    (ref) =>
      Effect.map(
        AtomRegistry.getResult(registry, HomeworkPhotos.picture({ accountId, ref })),
        (shown) => shown._tag,
      ),
    { concurrency: 1 },
  );

const names = (rejected: ReadonlyArray<Outbox.Rejected>) =>
  rejected.map(({ name, reason }) => `${name} ${reason._tag}`);

it.effect("a photo still being read when its sheet closes waits there for the next time", () =>
  Effect.gen(function* () {
    const open = yield* sheet("photo-sheet-closes");
    const leave = open.registry.mount(open.photos);
    const [read] = yield* open.reading();

    leave();
    yield* Deferred.succeed(read, taken);
    const [ref] = yield* open.drafted(1);

    assert.isDefined(ref);
    assert.deepStrictEqual([ref.width, ref.height, ref.type], [16, 24, "image/jpeg"]);
    assert.deepStrictEqual(yield* pictures(open, [ref]), ["Here"]);
  }),
);

it.effect("a save waits for a photo still being read, and sends the homework before it", () =>
  Effect.gen(function* () {
    const open = yield* sheet("photo-with-homework");
    yield* open.choose(Effect.succeed(taken));
    const [read] = yield* open.reading();

    open.press(() => true);
    assert.isTrue(open.registry.get(open.save).waiting);
    yield* Deferred.succeed(read, taken);

    assert.strictEqual((yield* open.result(open.save))._tag, "Done");
    assert.deepStrictEqual(yield* open.waiting, [
      "homework.create",
      "homework.addPhoto",
      "homework.addPhoto",
    ]);
    yield* open.entered(2);
    yield* open.drafted(0);
  }),
);

it.effect("a photo that fails while the save waits for it keeps the sheet as it is", () =>
  Effect.gen(function* () {
    const open = yield* sheet("photo-fails");
    const state = HomeworkPhotos.state({ accountId: open.accountId, place: { draft: "new" } });

    yield* open.choose(Effect.succeed(taken));
    const [read] = yield* open.reading();
    open.press(() => true);
    yield* Deferred.fail(read, Photos.Unreadable.make());

    const unsaved = yield* Effect.flip(open.result(open.save));

    assert.strictEqual(unsaved._tag, "HomeworkState.Unsaved");
    assert.deepStrictEqual(open.registry.get(state), {
      running: false,
      problem: Option.some("Photos.Unreadable"),
    });
    yield* open.drafted(1);
    assert.deepStrictEqual(yield* open.waiting, []);

    // The student saw it. The next press enters the homework with the photo that is there.
    open.press(() => true);
    yield* open.result(open.save);
    yield* open.entered(1);
  }),
);

it.effect(
  "a homework refused after its sheet closed keeps its photo, and a retry enters both",
  () =>
    Effect.gen(function* () {
      const open = yield* sheet("photo-refused");

      const space = (kind: "in" | "out") =>
        open.run(
          Effect.flatMap(SqlClient.SqlClient, (sql) =>
            kind === "out"
              ? sql`delete from sync_space where id = ${notebook}`
              : PulledTesting.spaces({ [notebook]: "notebook" }),
          ),
        );

      yield* open.choose(Effect.succeed(taken));
      const refs = yield* open.drafted(1);
      yield* space("out");
      open.press(() => false);

      assert.strictEqual((yield* open.result(open.save))._tag, "Filed");
      const refused = yield* open.refused;

      assert.deepStrictEqual(names(refused).sort(), [
        "homework.addPhoto Sync.NotMember",
        "homework.create Sync.NotMember",
      ]);
      assert.deepStrictEqual(yield* pictures(open, refs), ["Here"]);
      yield* open.drafted(0);

      yield* space("in");
      const created = refused.find(({ name }) => name === Homework.create.name);
      assert.isDefined(created);
      const retry = RefusalsState.retry({ accountId: open.accountId, card: "card" });
      open.registry.set(retry, {
        refused: created,
        hanging: refused.filter((each) => each !== created),
      });
      yield* open.result(retry);

      assert.deepStrictEqual(yield* open.refused, []);
      yield* open.entered(1);
      assert.deepStrictEqual(yield* pictures(open, refs), ["Here"]);
    }),
);

it.effect("Verwerfen drops the photos at once, and one still being read lands nowhere", () =>
  Effect.gen(function* () {
    const open = yield* sheet("photo-discarded");
    const discard = HomeworkState.discard(open.accountId);
    const state = HomeworkPhotos.state({ accountId: open.accountId, place: { draft: "new" } });
    const nothing = { running: false, problem: Option.none() };

    yield* open.choose(Effect.succeed(taken));
    const [read, put] = yield* open.reading();

    // A reload from here on finds nothing of the sheet.
    open.registry.set(discard, "new");
    yield* open.result(discard);
    yield* open.drafted(0);
    assert.deepStrictEqual(open.registry.get(state), nothing);

    yield* Deferred.succeed(read, taken);
    yield* Fiber.join(put);
    assert.deepStrictEqual(yield* open.run(PhotoDrafts.refs("new")), []);
    assert.deepStrictEqual(open.registry.get(state), nothing);
  }),
);

it.effect("the next sheet waits for no photo of the one before, and doesn't fail with it", () =>
  Effect.gen(function* () {
    const open = yield* sheet("photo-next-sheet");
    const discard = HomeworkState.discard(open.accountId);
    const [slow, put] = yield* open.reading();

    open.registry.mount(discard);
    open.registry.set(discard, "new");
    // The sheet is open again, for another homework.
    yield* open.choose(Effect.succeed({ ...taken, width: 24, height: 16 }));
    yield* open.result(discard);
    const left = yield* open.drafted(1);
    assert.deepStrictEqual(
      left.map(({ width }) => width),
      [24],
    );

    open.press(() => true);
    assert.strictEqual((yield* open.result(open.save))._tag, "Done");
    yield* Deferred.fail(slow, Photos.Unreadable.make());
    yield* Fiber.join(put);
    assert.deepStrictEqual(yield* open.waiting, ["homework.create", "homework.addPhoto"]);

    const state = HomeworkPhotos.state({ accountId: open.accountId, place: { draft: "new" } });
    assert.deepStrictEqual(open.registry.get(state), { running: false, problem: Option.none() });
  }),
);

it.effect(
  "a photo's problem goes with what was dropped, and with the homework it was meant for",
  () =>
    Effect.gen(function* () {
      const open = yield* sheet("photo-problem-ends");
      const discard = HomeworkState.discard(open.accountId);
      const { accountId, registry } = open;
      const inSheet = HomeworkPhotos.state({ accountId, place: { draft: "new" } });
      const onPage = HomeworkPhotos.state({ accountId, place: { notebook, id } });
      const problems = () => [registry.get(inSheet).problem, registry.get(onPage).problem];
      const unreadable = Option.some("Photos.Unreadable");

      yield* open.choose(Effect.fail(Photos.Unreadable.make()));
      assert.deepStrictEqual(problems(), [unreadable, Option.none()]);
      registry.set(discard, "new");
      yield* open.result(discard);
      assert.deepStrictEqual(problems(), [Option.none(), Option.none()]);

      // The sheet closed with the press, so only the homework's page can still say it.
      const [read] = yield* open.reading();
      open.press(() => false);
      yield* Deferred.fail(read, Photos.Unreadable.make());
      yield* open.result(open.save);
      assert.deepStrictEqual(problems(), [Option.none(), unreadable]);

      registry.set(onPage, undefined);
      assert.deepStrictEqual(problems(), [Option.none(), Option.none()]);
    }),
);
