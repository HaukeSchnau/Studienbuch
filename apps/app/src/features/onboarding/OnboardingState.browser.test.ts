import { assert, it, vi } from "@effect/vitest";
import { Course, Enrollment, Notebook, NotebookProfile, SchoolClass } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Onboarding } from "./Onboarding.ts";
import { OnboardingState } from "./OnboardingState.ts";

// An app left open across a term's end, offline: the school's midnight brings the course step
// back with last term's choice, and the answer waits in the outbox.

const accountId = "term-change-lena";

const notebook = Notebook.Id.make("nb-lena");

const lena = Schema.decodeSync(NotebookProfile.DisplayName)("Lena");

const json = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** Lena chose Kunst in the first Halbjahr. Both halves offer Mathe to grade 9, and Kunst or Musik. */
const seed = Effect.gen(function* () {
  yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    insert into sync_space (id, kind, role, version) values
      ('nb-lena', 'notebook', 'owner', 1), ('demo', 'school', 'reader', 1)
  `;

  const offerings = ["2026-1", "2026-2"].flatMap((term) => [
    [`ma-${term}`, { courseId: "ma", termId: term, gradeLevels: [9], classIds: [] }],
    ...["ku", "mu"].map((course) => [
      `${course}-${term}`,
      { courseId: course, termId: term, gradeLevels: [9], classIds: [], groupKey: "ku-mu" },
    ]),
  ]);

  const rows = [
    ["nb-lena", "Notebook", "nb-lena", { schoolId: "demo" }],
    ["demo", "School", "demo", { name: "Demo-Gymnasium", timeZone: "Europe/Berlin" }],
    ["demo", "SchoolClass", "9a", { schoolYearId: "2026", name: "9a", gradeLevel: 9 }],
    ["demo", "SchoolClass", "9b", { schoolYearId: "2026", name: "9b", gradeLevel: 9 }],
    ...[
      ["2026-1", "2026-08-01", "2027-01-31"],
      ["2026-2", "2027-02-01", "2027-07-31"],
    ].map(([id = "", start, end]) => [
      "demo",
      "Term",
      id,
      { schoolYearId: "2026", name: id, dates: { start, end } },
    ]),
    ...offerings.map(([id, row]) => ["demo", "CourseOffering", id, row]),
    [
      "nb-lena",
      "Enrollment",
      "2026-1",
      { termId: "2026-1", gradeLevel: 9, classId: "9b", courseIds: ["ku", "ma"] },
    ],
  ] as const;

  for (const [space, table, id, data] of rows) {
    yield* sql`
      insert into base_row (space, tbl, id, version, data)
      values (${space}, ${table}, ${id}, 1, ${json(data)})
    `;
  }

  yield* Effect.flatMap(SyncClient.Service, (sync) =>
    sync.mutate(NotebookProfile.set, { notebook, displayName: lena, adult: false }),
  );
});

it("drops a draft given for another term, keeping name and age only for an unfinished first start", () => {
  const winter: OnboardingState.Draft = {
    ...OnboardingState.emptyDraft,
    name: "Lena B.",
    adult: true,
    step: "courses",
    gradeLevel: 9,
    chosen: ["mu"],
    termId: "2026-1",
  };

  const on = (term: string, displayName?: string) =>
    OnboardingState.draftFor(winter, {
      term: Option.some({ id: term }),
      profile: displayName === undefined ? {} : { displayName, adult: false },
    });

  assert.deepStrictEqual(
    [on("2026-1", "Lena"), on("2026-2", "Lena"), on("2026-2")],
    [
      winter,
      { ...OnboardingState.emptyDraft, termId: "2026-2" },
      { ...OnboardingState.emptyDraft, name: "Lena B.", adult: true, termId: "2026-2" },
    ],
  );
});

const termOf = (reading: Onboarding.Reading) =>
  reading._tag === "Ready" ? Option.getOrUndefined(reading.snapshot.term) : undefined;

it.effect(
  "an app open across a term's end asks for the new term's courses at the school's midnight",
  () =>
    Effect.gen(function* () {
      // Without fake timers, this fakes only `Date`, which the device's clock reads: 23:59:59.5 in
      // Berlin, and it stays there until the test moves it.
      vi.setSystemTime(Date.UTC(2027, 0, 31, 22, 59, 59, 500));
      yield* Effect.addFinalizer(() => Effect.sync(() => vi.useRealTimers()));

      const registry = AtomRegistry.make();
      yield* Effect.addFinalizer(() => Effect.sync(() => registry.dispose()));

      // Signed in on a public computer, so the engine keeps its data in memory.
      yield* AtomRegistry.getResult(
        registry,
        Atom.runtime(AccountEngine.device).atom(
          Effect.flatMap(SessionStore.Service, (store) =>
            store.signedIn({ accountId, token: Redacted.make("token"), demo: false }, true),
          ),
        ),
      );

      const runtime = Atom.runtime(AccountEngine.app(accountId));
      registry.mount(runtime);

      const onEngine = <A, E>(
        effect: Effect.Effect<A, E, SyncClient.Service | SqlClient.SqlClient>,
      ) => AtomRegistry.getResult(registry, runtime.atom(effect), { suspendOnWaiting: true });

      yield* onEngine(seed);

      const reading = OnboardingState.reading(accountId);
      registry.mount(reading);
      registry.mount(OnboardingState.finish(accountId));

      const until = (shown: (now: Onboarding.Reading) => boolean) =>
        AtomRegistry.toStreamResult(registry, reading).pipe(
          Stream.filter(shown),
          Stream.runHead,
          Effect.map(Option.getOrThrow),
        );

      const before = yield* until(
        (now) => now._tag === "Ready" && now.snapshot.profile.displayName === lena,
      );

      assert.deepStrictEqual([termOf(before)?.id, Onboarding.next(before)], ["2026-1", "done"]);

      vi.setSystemTime(Date.UTC(2027, 0, 31, 23, 0, 0, 500));

      const after = yield* until((now) => Onboarding.next(now) === "courses");
      const summer = termOf(after);

      assert.isDefined(summer);
      assert.strictEqual(summer.id, "2026-2");

      // The step starts from last term's Jahrgang, Klasse and Kunst.
      const earlier = Option.getOrThrow(Onboarding.earlier(summer));
      const classId = Option.fromNullishOr(earlier.classId);
      const chooser = Onboarding.chooser(summer, earlier.gradeLevel, classId);
      const chosen = Onboarding.startingChoice(summer, chooser);

      assert.deepStrictEqual([earlier.gradeLevel, chooser.classId], [9, SchoolClass.Id.make("9b")]);
      assert.deepStrictEqual([...chosen], [Course.Id.make("ku")]);

      // A winter draft another device's finish left behind. The summer step shows without it, and
      // "Fertig" without an edit doesn't save, so its tag stays winter.
      const draft = OnboardingState.draft(accountId);
      registry.mount(draft);
      yield* AtomRegistry.getResult(registry, draft);

      registry.set(draft, {
        ...OnboardingState.emptyDraft,
        name: "Lena B.",
        adult: true,
        step: "courses",
        termId: "2026-1",
      });

      // "Fertig", still offline: the choice waits for the server beside the first start's name, which
      // isn't written a second time.
      registry.set(OnboardingState.finish(accountId), {
        notebook,
        profile: Option.none(),
        choice: Option.some({
          notebook,
          ...chooser,
          courseIds: Enrollment.courses(summer.offerings, chooser, chosen),
        }),
        refused: Option.none(),
      });

      yield* AtomRegistry.getResult(registry, OnboardingState.finish(accountId), {
        suspendOnWaiting: true,
      });

      assert.strictEqual(Onboarding.next(yield* AtomRegistry.getResult(registry, reading)), "done");
      assert.deepStrictEqual(
        yield* AtomRegistry.getResult(registry, draft),
        OnboardingState.emptyDraft,
        "an earlier term's draft goes",
      );

      const waiting = yield* onEngine(SyncClient.pending.run());

      assert.deepStrictEqual(
        waiting.map((command) => command.name),
        [NotebookProfile.set.name, Enrollment.set.name],
      );
    }).pipe(Effect.scoped),
);
