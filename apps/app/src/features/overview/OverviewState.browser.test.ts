import { expect, it } from "@effect/vitest";
import { CivilTime, DateText, Homework, Notebook, NotebookProfile } from "@stu/core";
import { Ports, SyncClient, SyncQuery } from "@stu/sync/client";
import { DayLine } from "@stu/domain-ui/timetable/DayLine";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { KeysState } from "../keys/KeysState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { OverviewState } from "./OverviewState.ts";

// The home reads the first start's query for the name and the homework query for the panel. Each
// runs again for a write to what it reads and for nothing else, on the app's own engine.

const accountId = "reads-lena";

const notebook = Notebook.Id.make("nb-lena");

const homeworkId = Homework.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427");

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

const today = Schema.decodeSync(CivilTime.PlainDate)("2026-11-16");

const before = Schema.decodeSync(CivilTime.PlainDate)("2026-11-09");

/**
 * An engine that stays offline, with a notebook at a school, one homework and one refused change,
 * as a pull leaves them.
 */
const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1)
  `;

  yield* sql`
    insert into base_row (space, tbl, id, version, data) values
      ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
      ('demo', 'School', 'demo', 1, '{"name":"Demo-Gymnasium","timeZone":"Europe/Berlin"}'),
      ('nb-lena', 'Homework', ${homeworkId}, 1, '{"courseId":"c-1","title":"Vokabeln","dueOn":"2026-11-20"}')
  `;

  yield* sql`
    insert into sync_rejected_command (client_id, mutation_id, name, version, args, at, reason)
    values ('client-old', 7, 'homework.create', 1, '{}', 0, '{"_tag":"Sync.NotMember","space":"nb-tom"}')
  `;
});

/** The refused changes the home's panel lists. */
const refusalsOf = (reading: Option.Option<Option.Option<HomeworkState.Reading>>) =>
  Option.match(Option.flatten(reading), { onNone: () => [], onSome: (each) => each.refusals });

/** `query`, counting its runs. Reactivity starts a run inside the write that invalidates it. */
const counted = <A, E>(query: SyncQuery.SyncQuery<void, A, E>) => {
  const runs = { count: 0 };

  const each: SyncQuery.SyncQuery<void, A, E> = {
    keys: query.keys,
    run: () =>
      Effect.suspend(() => {
        runs.count += 1;

        return query.run();
      }),
  };

  return { runs, query: each };
};

/**
 * A device signed in as `account`, on a public computer unless told otherwise, so its engine keeps
 * the data in memory.
 */
const device = Effect.fnUntraced(function* (account: string, publicComputer = true) {
  const registry = AtomRegistry.make();
  yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

  // Every test file here shares the browser's storage, so the account goes with the test, pass or fail.
  yield* Effect.addFinalizer(() =>
    Effect.orDie(
      AtomRegistry.getResult(
        registry,
        Atom.runtime(AccountEngine.device).atom(AccountEngine.forgetIfHeld(account, Effect.void)),
        { suspendOnWaiting: true },
      ),
    ),
  );

  yield* AtomRegistry.getResult(
    registry,
    Atom.runtime(AccountEngine.device).atom(
      Effect.flatMap(SessionStore.Service, (store) =>
        store.signedIn(
          { accountId: account, token: Redacted.make("token"), demo: false },
          publicComputer,
        ),
      ),
    ),
  );

  const runtime = Atom.runtime(AccountEngine.app(account));
  registry.mount(runtime);

  const onEngine = <A, E>(effect: Effect.Effect<A, E, AccountEngine.Running>) =>
    AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

  yield* onEngine(seed);

  return { registry, runtime, onEngine };
});

it.effect("the home's queries run again for writes to what they read, and only for those", () =>
  Effect.gen(function* () {
    const { registry, runtime, onEngine } = yield* device(accountId);

    const onboarding = counted(OnboardingState.query);
    const homework = counted(HomeworkState.query);

    const mounted = <A, E>(query: SyncQuery.SyncQuery<void, A, E>) => {
      const atom = SyncQuery.family(runtime, query)();
      registry.mount(atom);

      return Effect.as(AtomRegistry.getResult(registry, atom), atom);
    };

    /** Waits until `atom` shows `shown`, which also means the run that read it has ended. */
    const until = <A, E>(
      atom: Atom.Atom<AsyncResult.AsyncResult<A, E>>,
      shown: (value: A) => boolean,
    ) => AtomRegistry.toStreamResult(registry, atom).pipe(Stream.filter(shown), Stream.runHead);

    const firstStart = yield* mounted(onboarding.query);
    const panel = yield* mounted(homework.query);

    const runs = () => ({ onboarding: onboarding.runs.count, homework: homework.runs.count });

    expect(runs()).toEqual({ onboarding: 1, homework: 1 });

    yield* onEngine(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutate(NotebookProfile.set, {
          notebook,
          displayName: lena,
          adult: false,
        }),
      ),
    );

    expect(runs(), "after the profile").toEqual({ onboarding: 2, homework: 1 });

    yield* onEngine(
      Effect.flatMap(SyncClient.Service, (sync) =>
        sync.mutate(Homework.setDone, {
          notebook,
          id: homeworkId,
          doneOn: today,
        }),
      ),
    );

    expect(runs(), "after a homework").toEqual({ onboarding: 2, homework: 2 });

    // A run that is still going takes a new invalidation as one more run once it ends, so the
    // counts below are exact only once both screens show the writes above.
    yield* until(
      firstStart,
      (now) => now._tag === "Ready" && now.student.profile.displayName === lena,
    );

    const [refused] = refusalsOf(
      yield* until(panel, (now) =>
        Option.exists(now, (reading) =>
          reading.homework.some((each) => each.id === homeworkId && each.doneOn !== undefined),
        ),
      ),
    );

    expect(refused?.name).toBe(Homework.create.name);

    if (refused !== undefined) {
      yield* onEngine(Effect.flatMap(SyncClient.Service, (sync) => sync.dismiss(refused)));
    }

    expect(runs(), "after dismissing a refusal").toEqual({ onboarding: 3, homework: 3 });

    yield* until(panel, (now) => now.pipe(Option.some, refusalsOf).length === 0);
  }).pipe(Effect.scoped),
);

it.effect(
  "a timetable the device can't read leaves the day its name, and the rest of the home",
  () =>
    Effect.gen(function* () {
      const { registry, onEngine } = yield* device("reads-tom");

      // A lesson row that lacks what every lesson has.
      yield* onEngine(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
          insert into base_row (space, tbl, id, version, data)
          values ('demo', 'Lesson', 'broken', 1, '{"date":"2026-11-16"}')
        `,
        ),
      );

      yield* AtomRegistry.toStream(registry, OverviewState.overview("reads-tom")).pipe(
        Stream.filter(Option.isSome),
        Stream.runHead,
      );

      const now = registry.get(DeviceStatus.now("reads-tom"));

      expect(Option.isSome(now)).toBe(true);
      expect(
        Option.map(registry.get(OverviewState.agenda("reads-tom")), ({ card, day }) => ({
          card,
          stops: day.stops,
          alone: day.alone,
          title: day.rest.title,
        })),
      ).toEqual(
        Option.map(now, ({ date }) => ({
          card: undefined,
          stops: [],
          alone: "bag",
          title: DateText.weekday(date),
        })),
      );
    }).pipe(Effect.scoped),
);

it.each<{
  readonly name: string;
  readonly news?: DayLine.News;
  readonly on?: CivilTime.PlainDate;
  readonly moves: boolean;
}>([
  { name: "good news, seen for the first time", news: "off", moves: true },
  { name: "good news of another day before", news: "off", on: before, moves: true },
  { name: "good news celebrated today", news: { missed: ["l-1"] }, on: today, moves: false },
  { name: "a day as planned", moves: false },
])("the wave celebrates once a day: $name", ({ news, on, moves }) => {
  const now = { date: today, time: 0, at: 0, timeZone: "Europe/Berlin" };
  const day = { ...DayLine.unknown(today), news };

  const registry = AtomRegistry.make({
    initialValues: [
      [DeviceStatus.now(accountId), Option.some(now)],
      [
        OverviewState.agenda(accountId),
        Option.some({
          day,
          heading: undefined,
          card: undefined,
          stand: undefined,
          lastCourses: undefined,
        }),
      ],
      [OverviewState.celebrated(accountId), AsyncResult.success(on === undefined ? {} : { on })],
    ],
  });

  expect(Option.isSome(registry.get(OverviewState.celebration(accountId)))).toBe(moves);
  registry.dispose();
});

// Past the day, the banner promises one more question only where the app will ask it.
it.effect.each([
  { name: "opened", canSave: true },
  { name: "never-opened", opened: false, canSave: false },
  { name: "public", publicComputer: true, canSave: false },
])("past the school's last day the home knows whether the entries can be saved: $name", (row) =>
  Effect.gen(function* () {
    const account = `ended-${row.name}`;
    const { registry, onEngine } = yield* device(account, row.publicComputer ?? false);

    yield* onEngine(
      Effect.gen(function* () {
        if (row.opened ?? true) {
          const secrets = yield* Ports.DeviceSecrets;
          yield* secrets.set("root-key", new Uint8Array(32).fill(7));
        }

        const sql = yield* SqlClient.SqlClient;

        yield* sql`
          insert into base_row (space, tbl, id, version, data)
          values ('demo', 'SchoolEnd', 'demo', 1, '{"endsOn":"1969-07-31"}')
        `;
      }),
    );

    // Kept on screen, or the second look below would read everything afresh.
    registry.mount(OverviewState.overview(account));

    const ending = yield* AtomRegistry.toStream(registry, OverviewState.overview(account)).pipe(
      Stream.map(Option.flatMap((overview) => overview.ending)),
      Stream.filter(Option.isSome),
      Stream.runHead,
    );

    expect(
      Option.map(Option.flatten(ending), ({ passed, canSave }) => ({ passed, canSave })),
    ).toEqual(Option.some({ passed: true, canSave: row.canSave }));

    if (row.opened ?? true) return;

    // The student opens the notebook while the banner shows.
    yield* onEngine(
      Effect.flatMap(Ports.DeviceSecrets, (secrets) =>
        secrets.set("root-key", new Uint8Array(32).fill(7)),
      ),
    );

    registry.refresh(KeysState.status(account));

    yield* AtomRegistry.toStream(registry, OverviewState.overview(account)).pipe(
      Stream.filter(
        Option.exists(({ ending: now }) => Option.exists(now, ({ canSave }) => canSave)),
      ),
      Stream.runHead,
    );
  }).pipe(Effect.scoped),
);
