import { assert, expect, it } from "@effect/vitest";
import { Absence, CivilTime, Course, Notebook, SchoolYear, Signature, Term } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Reactivity from "effect/reactivity/Reactivity";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import { SessionStore } from "../../infra/auth/SessionStore.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { RefusalsState } from "../refusals/RefusalsState.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { ReplacedState } from "../replaced/ReplacedState.ts";
import type { AbsenceBook } from "./AbsenceBook.ts";
import { AbsenceReplaced } from "./AbsenceReplaced.ts";
import { AbsencesState } from "./AbsencesState.ts";

const accountId = "absences-confirmed-lena";

const absence = (date: string) =>
  JSON.stringify({
    termId: "2026-1",
    days: { start: date, end: date },
    reason: "Krank",
    courses: [{ courseId: "ma", lessons: [date] }],
  });

// The view lists waiting rows first. Lena notes an absence, and the server confirms it: the absence
// keeps its place, so the list doesn't move under her or draw again.
it.effect("a confirmed absence keeps its place in what the device reads", () =>
  Effect.gen(function* () {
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

    yield* AtomRegistry.getResult(
      registry,
      runtime.atom(
        Effect.gen(function* () {
          yield* Effect.flatMap(SyncClient.Service, (sync) => sync.setOffline(true));
          const sql = yield* SqlClient.SqlClient;

          yield* sql`insert into sync_space (id, kind, role, version) values ('nb-lena', 'notebook', 'owner', 1)`;
          yield* sql`
            insert into base_row (space, tbl, id, version, data) values
              ('nb-lena', 'Notebook', 'nb-lena', 1, '{"schoolId":"demo"}'),
              ('nb-lena', 'Absence', 'a-a', 1, ${absence("2026-09-10")}),
              ('nb-lena', 'Absence', 'a-c', 1, ${absence("2026-10-01")})
          `;
          yield* sql`insert into pending_row (space, tbl, id, data) values ('nb-lena', 'Absence', 'a-b', ${absence("2026-11-05")})`;
        }),
      ),
      { suspendOnWaiting: true },
    );

    // The first screen that shows after a start already holds the notebook. One drawn while it is
    // still being read would tell her that nothing is open.
    const first = yield* AtomRegistry.toStream(registry, AbsencesState.screen(accountId)).pipe(
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.map(Option.flatten),
    );

    expect(Option.map(first, (shown) => Option.isSome(shown.reading))).toEqual(Option.some(true));

    const reading = AbsencesState.reading(accountId);
    registry.mount(reading);

    /** The absences' ids once the device reads `a-b` as waiting or not. */
    const ids = (waiting: boolean) =>
      AtomRegistry.toStream(registry, reading).pipe(
        Stream.map((result) =>
          AsyncResult.value(result).pipe(Option.flatten, Option.getOrUndefined),
        ),
        Stream.filter(
          (held) =>
            held?.absences.some((each) => each.id === "a-b" && each.waiting === waiting) === true,
        ),
        Stream.map((held) => held?.absences.map((each) => each.id)),
        Stream.runHead,
      );

    const saved = yield* ids(true);

    // What the server's confirmation does: the row moves from the outbox's rows to the base.
    yield* AtomRegistry.getResult(
      registry,
      runtime.atom(
        Effect.gen(function* () {
          const sql = yield* SqlClient.SqlClient;

          yield* sql`delete from pending_row where id = 'a-b'`;
          yield* sql`insert into base_row (space, tbl, id, version, data) values ('nb-lena', 'Absence', 'a-b', 2, ${absence("2026-11-05")})`;
          yield* Effect.flatMap(Reactivity.Reactivity, (reactivity) =>
            reactivity.invalidate(["Absence"]),
          );
        }),
      ),
      { suspendOnWaiting: true },
    );

    expect(saved).toEqual(Option.some(["a-a", "a-b", "a-c"]));
    expect(yield* ids(false)).toEqual(saved);
  }).pipe(Effect.scoped),
);

const date = Schema.decodeSync(CivilTime.PlainDate);

it("offers February's courses from its first day, before the student has answered", () => {
  const term = (id: string, start: string, end: string) => ({
    id,
    row: {
      schoolYearId: SchoolYear.Id.make("2026"),
      name: id,
      dates: {
        start: date(start),
        end: date(end),
      },
    },
  });

  const chosen = (termId: string) => ({
    termId: Term.Id.make(termId),
    gradeLevel: 11,
    courseIds: [Course.Id.make("ma")],
  });

  const held: AbsencesState.Reading = {
    notebook: Notebook.Id.make("nb-lena"),
    terms: [term("2026-1", "2026-08-01", "2027-01-31"), term("2026-2", "2027-02-01", "2027-07-31")],
    enrollments: [chosen("2026-1")],
    kept: [],
    carried: [chosen("2026-2")],
    absences: [],
    refusals: [],
    ofAge: false,
    school: {},
    courses: new Map(),
    codes: new Map(),
    looks: new Map(),
    replaced: [],
  };

  const terms = (today: string) =>
    AbsencesState.shown(held, { readable: true, disconnected: false }, date(today)).enrollments.map(
      ({ termId }) => termId,
    );

  expect(terms("2027-01-31")).toEqual(["2026-1"]);
  expect(terms("2027-02-01")).toEqual(["2026-1", "2026-2"]);
});

const notebook = Notebook.Id.make("nb-lena");
const day = date("2026-11-05");
const missedOn = date("2026-09-10");
const stored = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";

const signature: Signature.Drawn = {
  id: Signature.Id.make("9b2f1c1e-6c0b-4b51-9c0e-3f1f5d9b7a10"),
  strokes: Schema.decodeSync(Signature.Strokes)("M120 210l3 -2"),
  signedOn: day,
};

/** Lena took Mathe in the term. */
const enrolled: AccountEngineTesting.Pulled = [
  notebook,
  "Enrollment",
  "2026-1",
  { termId: "2026-1", gradeLevel: 9, classId: null, courseIds: ["ma"] },
];

/** She holds one absence, signed by a parent. */
const held = {
  termId: "2026-1",
  days: { start: "2026-09-10", end: "2026-09-10" },
  reason: "Krank",
  courses: [{ courseId: "ma", lessons: ["2026-09-10"] }],
  exams: [{ courseId: "ma", date: "2026-09-10", settled: false }],
  parentSignature: { ...signature, signedOn: "2026-11-05" },
  classTeacherSignature: { ...signature, signedOn: "2026-11-05" },
};

const pulled: ReadonlyArray<AccountEngineTesting.Pulled> = [
  enrolled,
  [notebook, "Absence", stored, held],
];

const decodeReason = Schema.decodeSync(Absence.Reason);

/** The absence as its page showed it when it asked whether to delete it. */
const shownAs = (id: string): AbsenceBook.Stored => ({
  id,
  waiting: false,
  termId: Term.Id.make("2026-1"),
  days: { start: missedOn, end: missedOn },
  reason: decodeReason("Krank"),
  courses: [{ courseId: Course.Id.make("ma"), lessons: [missedOn] }],
  parentSignature: signature,
  classTeacherSignature: signature,
});

const teacher = Absence.Teacher.make({ courseId: Course.Id.make("ma") });
const reason = decodeReason("Arzttermin");

/** What `useIsOpen` answers once the sheet has gone. */
const gone = () => false;

const closing: ReadonlyArray<
  readonly [
    change: string,
    press: (accountId: string, engine: AccountEngineTesting.Offline) => void,
  ]
> = [
  [
    Absence.enter.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.save(accountId), {
        open: gone,
        notebook,
        id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
        valid: {
          termId: Term.Id.make("2026-1"),
          days: { start: day, end: day },
          reason,
          courses: [{ courseId: Course.Id.make("ma"), lessons: [day] }],
          exams: [{ courseId: Course.Id.make("ma"), date: day, kind: "Klausur" }],
          partDays: [],
        },
        touched: { reason: "Arzttermin" },
      }),
  ],
  [
    Absence.sign.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.sign(accountId), {
        open: gone,
        notebook,
        id: stored,
        signer: teacher,
        signature: { ...signature, follows: signature.id },
      }),
  ],
  [
    Absence.unsign.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.unsign(accountId), {
        notebook,
        id: stored,
        signer: Absence.Parent.make({}),
        signature: signature.id,
      }),
  ],
  [
    Absence.classTeacherSign.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.sign(accountId), {
        open: gone,
        notebook,
        id: stored,
        signer: Absence.ClassTeacher.make({}),
        signature,
      }),
  ],
  [
    Absence.classTeacherUnsign.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.unsign(accountId), {
        notebook,
        id: stored,
        signer: Absence.ClassTeacher.make({}),
        signature: signature.id,
      }),
  ],
  [
    Absence.settleExam.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.settleExam(accountId), {
        notebook,
        exam: {
          absence: stored,
          courseId: Course.Id.make("ma"),
          date: missedOn,
        },
        settled: true,
      }),
  ],
  [
    Absence.delete.name,
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.remove(accountId), { notebook, seen: shownAs(stored) }),
  ],
];

// Closing a sheet resets its action, and the student believes the press was saved.
it.effect.each(closing)("%s is kept when its screen closes with the press", ([change, press]) =>
  Effect.gen(function* () {
    const accountId = `absences-closed-${change}`;
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);

    // The screen under the sheet has read the notebook. It keeps reading, so its
    // first value is enough.
    engine.registry.mount(AbsencesState.reading(accountId));
    yield* AtomRegistry.getResult(engine.registry, AbsencesState.reading(accountId));

    press(accountId, engine);

    expect(yield* engine.waiting).toEqual([change]);
  }).pipe(Effect.scoped),
);

// The trash of one absence and then of the next, faster than the first is written.
it.effect("a second delete doesn't stop the first", () =>
  Effect.gen(function* () {
    const accountId = "absences-two-deletes";
    const other = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

    const engine = yield* AccountEngineTesting.offline(
      accountId,
      pulled.flatMap((row) => {
        const [space, table, id, data] = row;

        return id === stored ? [row, [space, table, other, data] as const] : [row];
      }),
    );

    engine.registry.mount(AbsencesState.reading(accountId));
    yield* AtomRegistry.getResult(engine.registry, AbsencesState.reading(accountId));

    const remove = AbsencesState.remove(accountId);
    engine.registry.mount(remove);
    engine.registry.set(remove, { notebook, seen: shownAs(stored) });
    engine.registry.set(remove, { notebook, seen: shownAs(other) });
    yield* engine.result(remove);

    expect(yield* engine.waiting).toEqual([Absence.delete.name, Absence.delete.name]);
  }).pipe(Effect.scoped),
);

// Deleted here while another device changed it, then noted again: back beside the new one, its
// lessons would count twice.
it.effect("a deleted absence comes back whole, but not beside another of its lessons", () =>
  Effect.gen(function* () {
    const accountId = "absences-back";
    const later = "6f9619ff-8b86-4011-b42d-00c04fc964ff";
    const signed = { ...held, classTeacherSignature: { ...signature, signedOn: "2026-11-09" } };
    const engine = yield* AccountEngineTesting.offline(accountId, [enrolled]);

    // What the replay of the delete filed (`Replaced.file`).
    yield* engine.result(
      Atom.runtime(AccountEngine.app(accountId)).atom(
        Effect.flatMap(
          SqlClient.SqlClient,
          (sql) => sql`
            insert into sync_replaced (space, tbl, id, part, data, at)
            values (${notebook}, 'Absence', ${stored}, '', ${JSON.stringify(signed)}, 0)
          `,
        ),
      ),
    );

    const reading = AbsencesState.reading(accountId);
    engine.registry.mount(reading);

    /** The card and the absences, once the device holds `count` of them. */
    const shown = (count: number) =>
      AtomRegistry.toStreamResult(engine.registry, reading).pipe(
        Stream.filter(Option.isSome),
        Stream.map(({ value }) => value),
        Stream.filter(({ absences }) => absences.length === count),
        Stream.map((held) => ({ absences: held.absences, cards: AbsenceReplaced.all(held, day) })),
        Stream.runHead,
        Effect.map(Option.getOrThrow),
      );

    const open = yield* shown(0);
    expect(open.cards.map(({ card }) => card.take)).toEqual(["Wiederherstellen"]);

    const save = AbsencesState.save(accountId);
    engine.registry.mount(save);
    engine.registry.set(save, {
      open: () => true,
      notebook,
      id: later,
      valid: {
        termId: Term.Id.make("2026-1"),
        days: { start: missedOn, end: missedOn },
        reason,
        courses: [{ courseId: Course.Id.make("ma"), lessons: [missedOn] }],
        exams: [],
        partDays: [],
      },
      touched: {},
    });
    expect((yield* shown(1)).cards.map(({ card }) => card.take)).toEqual([undefined]);

    const remove = AbsencesState.remove(accountId);
    engine.registry.mount(remove);
    engine.registry.set(remove, { notebook, seen: shownAs(later) });
    const [again] = (yield* shown(0)).cards;
    assert.isDefined(again);
    expect(again.card.take).toBe("Wiederherstellen");

    const take = ReplacedState.take({ accountId, card: ReplacedState.cardOf(again.versions) });
    engine.registry.mount(take);
    engine.registry.set(take, again.versions);

    const back = yield* shown(1);
    expect(back.cards).toEqual([]);
    expect(
      back.absences.map(({ id, parentSignature, classTeacherSignature }) => [
        id,
        parentSignature?.signedOn,
        classTeacherSignature?.signedOn,
      ]),
    ).toEqual([[stored, day, CivilTime.addDays(day, 4)]]);
  }).pipe(Effect.scoped),
);

const refusing: ReadonlyArray<
  readonly [
    change: string,
    reason: string,
    press: (accountId: string, engine: AccountEngineTesting.Offline) => void,
  ]
> = [
  [
    Absence.enter.name,
    "Absence.CourseNotChosen",
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.save(accountId), {
        open: gone,
        notebook,
        id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
        valid: {
          termId: Term.Id.make("2026-1"),
          days: { start: day, end: day },
          reason,
          courses: [{ courseId: Course.Id.make("kunst"), lessons: [day] }],
          exams: [],
          partDays: [],
        },
        touched: { reason: "Arzttermin" },
      }),
  ],
  [
    Absence.sign.name,
    "Absence.NotFound",
    (accountId, { pressAndClose }) =>
      pressAndClose(AbsencesState.sign(accountId), {
        open: gone,
        notebook,
        id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
        signer: Absence.Parent.make({}),
        signature,
      }),
  ],
];

// Another device changed what the form was about, and its screen closed with the press: only the
// refused change's card can still tell the student.
it.effect.each(refusing)(
  "%s refused after its screen closed keeps its reason",
  ([change, reason, press]) =>
    Effect.gen(function* () {
      const accountId = `absences-refused-${change}`;
      const engine = yield* AccountEngineTesting.offline(accountId, pulled);

      engine.registry.mount(AbsencesState.reading(accountId));
      yield* AtomRegistry.getResult(engine.registry, AbsencesState.reading(accountId));

      press(accountId, engine);

      expect(yield* engine.refused).toEqual([[change, reason]]);
      expect(yield* engine.waiting).toEqual([]);
    }).pipe(Effect.scoped),
);

// The absence was refused, so its signature was too. Tried alone, the signature fails again.
it.effect("a retry of a refused absence brings its signature back with it", () =>
  Effect.gen(function* () {
    const accountId = "absences-retry-together";
    const engine = yield* AccountEngineTesting.offline(accountId, pulled);
    const runtime = Atom.runtime(AccountEngine.app(accountId));

    engine.registry.mount(AbsencesState.reading(accountId));
    yield* AtomRegistry.getResult(engine.registry, AbsencesState.reading(accountId));

    for (const [, , press] of refusing) press(accountId, engine);

    expect(yield* engine.refusedAfter(2)).toHaveLength(2);

    // The student takes the course in again.
    yield* engine.result(
      runtime.atom(
        Effect.flatMap(SqlClient.SqlClient, (sql) => {
          const chosen = {
            termId: "2026-1",
            gradeLevel: 9,
            classId: null,
            courseIds: ["kunst", "ma"],
          };

          return sql`update base_row set data = ${JSON.stringify(chosen)} where tbl = 'Enrollment'`;
        }),
      ),
    );

    const [group] = RefusedEntries.groups(
      yield* engine.result(runtime.atom(SyncClient.refusals.run())),
    );

    assert.isDefined(group);
    const retry = RefusalsState.retry({ accountId, card: "card" });

    engine.registry.set(retry, { refused: group.rejected, hanging: group.hanging });
    yield* engine.result(retry);

    expect(yield* engine.waiting).toEqual([Absence.enter.name, Absence.sign.name]);
    expect(yield* engine.result(runtime.atom(SyncClient.refusals.run()))).toEqual([]);
  }).pipe(Effect.scoped),
);

// The signing page turns blank once its absence is gone, so it could never show the refusal, and the
// drawing went with it.
it.effect("a signature on an absence deleted meanwhile is kept, also while its page is open", () =>
  Effect.gen(function* () {
    const engine = yield* AccountEngineTesting.offline("absences-sign-gone-open", pulled);
    const sign = AbsencesState.sign("absences-sign-gone-open");

    engine.registry.mount(sign);
    engine.registry.set(sign, {
      open: () => true,
      notebook,
      id: "6f9619ff-8b86-4011-b42d-00c04fc964ff",
      signer: Absence.Parent.make({}),
      signature,
    });
    yield* Effect.exit(engine.result(sign));

    expect(yield* engine.refused).toEqual([[Absence.sign.name, "Absence.NotFound"]]);
  }).pipe(Effect.scoped),
);
