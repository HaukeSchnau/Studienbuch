import { describe, expect, it } from "@effect/vitest";
import { Sync, Tx } from "@stu/sync";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Grade } from "../grades/Grade.ts";
import { Course } from "../school/Course.ts";
import { CourseOffering } from "../school/CourseOffering.ts";
import { ImportStatus } from "../school/ImportStatus.ts";
import { Term } from "../school/Term.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { CourseHistory } from "./CourseHistory.ts";
import { Enrollment } from "./Enrollment.ts";

const { notebook, term, nextTerm } = Fixture;

const winter: CourseHistory.Kept = {
  termId: term,
  gradeLevel: 11,
  classId: Fixture.class112,
  courseIds: [Fixture.german, Fixture.mathE],
};

const summer: CourseHistory.Kept = { termId: nextTerm, gradeLevel: 11, courseIds: [Fixture.mathG] };

/** Lena's Kurswahlen as the server holds them. */
const enrolled = (db: MemoryTx.Database, ...kurswahlen: ReadonlyArray<CourseHistory.Kept>) =>
  Fixture.write(
    db,
    Enrollment.Row,
    notebook,
    kurswahlen.map((each) => [each.termId, each]),
  );

/** The year-end job deleting a term's Kurswahl. */
const deleted = (db: MemoryTx.Database, termId: string) =>
  db.transaction(
    { actor: "server", writes: [Enrollment.Row], location: "server" },
    Effect.flatMap(Tx.Service, (tx) => tx.remove(Enrollment.Row, notebook, termId)),
  );

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, CourseHistory.Row.name, "course-history"));

/** Runs a command as an engine replays it, from its arguments' JSON, and counts the rows it writes. */
const counted = Effect.fn("CourseHistoryTest.counted")(function* <Args>(
  db: MemoryTx.Database,
  mutator: Sync.Mutator<
    string,
    Args,
    { readonly _tag: string },
    readonly [typeof CourseHistory.Row]
  >,
  args: Args,
) {
  const json = yield* Schema.encodeEffect(mutator.args)(args);
  const { run } = yield* Sync.invoke(mutator, mutator.version, json);
  let writes = 0;

  const counting = (tx: Tx.Interface): Tx.Interface => ({
    ...tx,
    insert: (table, space, id, row) => {
      writes += 1;

      return tx.insert(table, space, id, row);
    },
    patch: (table, space, id, fields) => {
      writes += 1;

      return tx.patch(table, space, id, fields);
    },
  });

  yield* db.transaction(
    { actor: "account-lena", writes: mutator.writes, location: "client" },
    Effect.flatMap(Tx.Service, (tx) => Effect.provideService(run, Tx.Service, counting(tx))),
  );

  return writes;
});

const keep = (db: MemoryTx.Database, kept: CourseHistory.Kept) =>
  counted(db, CourseHistory.keep, { notebook, ...kept });

describe("courseHistory.keep", () => {
  it.effect("keeps every term in one row, so two devices' keeps end in the same row", () =>
    Effect.gen(function* () {
      const first = yield* Fixture.make;
      const second = yield* Fixture.make;

      yield* enrolled(first, winter, summer);
      yield* enrolled(second, winter, summer);
      yield* keep(first, winter);
      yield* keep(first, summer);
      yield* keep(second, summer);
      yield* keep(second, winter);

      expect(stored(first)).toEqual({
        enrollments: [
          { termId: "demo-2026-27-summer", gradeLevel: 11, courseIds: ["demo-ma-g"] },
          {
            termId: "demo-2026-27-winter",
            gradeLevel: 11,
            classId: "demo-11.2",
            courseIds: ["demo-de-11.2", "demo-ma-e"],
          },
        ],
      });
      expect(stored(second)).toEqual(stored(first));
    }),
  );

  it.effect("follows a changed Kurswahl, and keeps the last copy once the Kurswahl is gone", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* enrolled(db, winter, summer);
      yield* keep(db, winter);
      yield* keep(db, summer);

      // The same Kurswahl in another order, with a course twice: what a replay may bring.
      const again = yield* keep(db, {
        ...summer,
        courseIds: [Fixture.mathG, Fixture.mathG],
      });

      // The student changed the winter's courses mid-term (Profil und Kurse).
      const lastChoice = { termId: term, gradeLevel: 11, courseIds: [Fixture.mathE] };

      yield* enrolled(db, lastChoice);
      const changed = yield* keep(db, lastChoice);

      // A device offline since the first choice replays its keep, before and after the year-end
      // deletion, and so does one that copied the last choice.
      const stale = yield* keep(db, winter);
      yield* deleted(db, term);
      const afterDeletion = [yield* keep(db, winter), yield* keep(db, lastChoice)];

      expect([again, changed, stale, ...afterDeletion]).toEqual([0, 1, 0, 0, 0]);
      expect(stored(db)).toEqual({
        enrollments: [
          { termId: "demo-2026-27-summer", gradeLevel: 11, courseIds: ["demo-ma-g"] },
          { termId: "demo-2026-27-winter", gradeLevel: 11, courseIds: ["demo-ma-e"] },
        ],
      });
    }),
  );
});

describe("CourseHistory.unkept", () => {
  it("lists each Kurswahl whose copy is missing or differs, however a decoded row spells it", () => {
    // A view row carries its space and id, and an absent class as `undefined`.
    const view = (kept: CourseHistory.Kept) => ({
      space: notebook,
      id: kept.termId,
      classId: undefined,
      ...kept,
    });

    const thirteenth = { ...summer, gradeLevel: 13 };

    expect(
      CourseHistory.unkept([view(winter), view(summer)], [summer, winter]).map(
        ({ termId }) => termId,
      ),
    ).toEqual([]);
    expect(
      CourseHistory.unkept([view(winter), view(thirteenth)], [summer]).map(({ termId }) => termId),
    ).toEqual([term, nextTerm]);
  });
});

describe("CourseHistory.taken", () => {
  it("gives each term its Kurswahl while the notebook holds it, and its copy after", () => {
    const art = { ...winter, courseIds: [Course.Id.make("demo-ku")] };

    expect(CourseHistory.taken([art], [summer, winter])).toEqual([art, summer]);
    expect(CourseHistory.taken([], [summer, winter])).toEqual([summer, winter]);
  });
});

describe("CourseHistory.takenBy", () => {
  const inYear = (id: Term.Id, start: string, end: string) => ({
    id,
    row: {
      schoolYearId: Fixture.schoolYear,
      name: id,
      dates: { start: Fixture.date(start), end: Fixture.date(end) },
    },
  });

  const held = {
    terms: [inYear(term, "2026-08-01", "2027-01-31"), inYear(nextTerm, "2027-02-01", "2027-07-31")],
    enrollments: [winter],
    kept: [],
    carried: [{ ...winter, termId: nextTerm }],
  };

  it.each([
    { name: "leaves the next Halbjahr out before it begins", today: "2027-01-31", taken: [winter] },
    {
      name: "reads it with the last Kurswahl from its first day",
      today: "2027-02-01",
      taken: [winter, { ...winter, termId: nextTerm }],
    },
    {
      name: "prefers what the student recorded for it once it was over",
      today: "2027-08-02",
      kept: [summer],
      taken: [winter, summer],
    },
    {
      name: "keeps it by the winter's copy once the Kurswahlen are deleted, if something is filed in it",
      today: "2027-09-01",
      enrollments: [],
      kept: [winter],
      filed: [{ termId: nextTerm }],
      taken: [winter, { ...winter, termId: nextTerm }],
    },
    {
      name: "leaves out one that follows a copy and holds nothing, for Noten to ask about",
      today: "2027-09-01",
      enrollments: [],
      kept: [winter],
      taken: [winter],
    },
  ])("$name", ({ today, enrollments = held.enrollments, kept = [], filed = [], taken }) => {
    expect(
      CourseHistory.takenBy({ ...held, enrollments, kept }, Fixture.date(today), filed),
    ).toEqual(taken);
  });
});

/** The import's Stand after it last read WebUntis at the UTC instant `observedAt`. */
const stand = (observedAt: string) => (db: MemoryTx.Database) =>
  Fixture.write(db, ImportStatus.Row, Fixture.school, [
    [
      Fixture.school,
      { observedAt: DateTime.makeUnsafe(observedAt), coveredUntil: Fixture.date("2027-08-02") },
    ],
  ]);

/** After both terms ended. */
const yearOver = stand("2027-08-02T05:00:00.000Z");

/** Mathematik for grade level 11 in the summer term, which the fixture offers nothing in. */
const summerMath = (db: MemoryTx.Database) =>
  Fixture.write(db, CourseOffering.Row, Fixture.school, [
    [
      CourseOffering.idFor(Fixture.mathG, nextTerm),
      { courseId: Fixture.mathG, termId: nextTerm, gradeLevels: [11], classIds: [] },
    ],
  ]);

/** Lena's winter term as she remembers it: Mathematik on E level, in class 11.2. */
const winterRecord = {
  notebook,
  termId: term,
  gradeLevel: 11,
  classId: Fixture.class112,
  courseIds: [Fixture.mathE],
};

/** What `record` keeps of it: Deutsch is required in 11.2. */
const winterRecorded = {
  termId: "demo-2026-27-winter",
  gradeLevel: 11,
  classId: "demo-11.2",
  courseIds: ["demo-de-11.2", "demo-ma-e"],
};

const summerRecord = {
  notebook,
  termId: nextTerm,
  gradeLevel: 11,
  classId: Fixture.class111,
  courseIds: [],
};

const summerRecorded = {
  termId: "demo-2026-27-summer",
  gradeLevel: 11,
  classId: "demo-11.1",
  courseIds: ["demo-ma-g"],
};

const record = (db: MemoryTx.Database, args: typeof CourseHistory.record.args.Type) =>
  counted(db, CourseHistory.record, args);

const remove = (db: MemoryTx.Database, termId: Term.Id) =>
  counted(db, CourseHistory.remove, { notebook, termId });

describe("courseHistory.record", () => {
  it.effect("enters an ended term beside the kept ones, through enrollment.set's checks", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* summerMath(db);
      yield* enrolled(db, summer);
      yield* keep(db, summer);
      yield* yearOver(db);

      const first = yield* record(db, winterRecord);

      const again = yield* record(db, {
        ...winterRecord,
        courseIds: [Fixture.mathE, Fixture.german],
      });

      expect([first, again]).toEqual([1, 0]);
      expect(stored(db)).toEqual({
        enrollments: [
          { termId: "demo-2026-27-summer", gradeLevel: 11, courseIds: ["demo-ma-g"] },
          winterRecorded,
        ],
      });
    }),
  );

  it.effect.each<{
    readonly name: string;
    readonly args: typeof CourseHistory.record.args.Type;
    /** The school's state before the command, after both terms ended unless it says otherwise. */
    readonly before?: typeof yearOver;
    readonly refusal: string;
  }>([
    {
      name: "a term the school doesn't have",
      args: { ...winterRecord, termId: Term.Id.make("demo-2025-26-winter") },
      refusal: "Enrollment.UnknownTerm",
    },
    {
      name: "a term that hasn't ended",
      args: { ...winterRecord, termId: nextTerm, courseIds: [] },
      before: stand("2027-02-01T05:00:00.000Z"),
      refusal: "CourseHistory.TermOpen",
    },
    {
      name: "any term before the import published a Stand",
      args: winterRecord,
      before: () => Effect.void,
      refusal: "CourseHistory.TermOpen",
    },
    {
      name: "a term whose Kurswahl the notebook holds",
      args: winterRecord,
      before: (db: MemoryTx.Database) => Effect.andThen(yearOver(db), enrolled(db, winter)),
      refusal: "CourseHistory.KurswahlHeld",
    },
    {
      name: "a course for other grade levels",
      args: { ...winterRecord, courseIds: [Fixture.mathE, Fixture.art] },
      refusal: "Enrollment.CourseNotOffered",
    },
    {
      name: "a choice that comes out without a course",
      args: { ...winterRecord, classId: Fixture.class111, courseIds: [] },
      refusal: "CourseHistory.NoCourses",
    },
  ])("refuses $name, and writes nothing", ({ args, before, refusal }) =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* (before ?? yearOver)(db);

      const error = yield* Effect.flip(record(db, args));

      expect(error._tag).toBe(refusal);
      expect(stored(db)).toBeUndefined();
    }),
  );

  it.effect("keeps two terms two devices recorded, whichever reaches the server first", () =>
    Effect.gen(function* () {
      const [first, second] = [yield* Fixture.make, yield* Fixture.make];

      for (const db of [first, second]) {
        yield* summerMath(db);
        yield* yearOver(db);
      }

      // Each device's command replays on the row the other's made.
      yield* record(first, winterRecord);
      yield* record(first, summerRecord);
      yield* record(second, summerRecord);
      yield* record(second, winterRecord);

      expect(stored(first)).toEqual({ enrollments: [summerRecorded, winterRecorded] });
      expect(stored(second)).toEqual(stored(first));
    }),
  );

  it.effect("takes the choice that reaches the server last when two devices record one term", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* yearOver(db);
      yield* record(db, winterRecord);
      yield* record(db, { ...winterRecord, courseIds: [Fixture.mathG] });

      expect(stored(db)).toEqual({
        enrollments: [{ ...winterRecorded, courseIds: ["demo-de-11.2", "demo-ma-g"] }],
      });
    }),
  );
});

// What the app notes by itself once a Halbjahr nobody answered for is over (`Enrollment.carriedToEnd`).
describe("courseHistory.note", () => {
  const chosen = { termId: nextTerm, gradeLevel: 11, classId: Fixture.class111 };
  const noted = { notebook, ...chosen, courseIds: [Fixture.mathE] };
  const note = (db: MemoryTx.Database) => counted(db, CourseHistory.note, noted);

  const over = Effect.gen(function* () {
    const db = yield* Fixture.make;

    yield* Fixture.offerSummer(db);
    yield* yearOver(db);

    return db;
  });

  it.effect("notes a Halbjahr once, and an answer that comes late replaces the note", () =>
    Effect.gen(function* () {
      const db = yield* over;
      const answer = { ...chosen, courseIds: [Fixture.mathG] };

      // The second is another device's.
      expect([yield* note(db), yield* note(db)]).toEqual([1, 0]);
      expect(stored(db)).toMatchObject({ enrollments: [{ courseIds: ["demo-ma-e"] }] });

      // The answer arrives with a pull, and the device copies it as any Kurswahl.
      yield* enrolled(db, answer);
      yield* keep(db, answer);

      expect(yield* note(db)).toBe(0);
      expect(stored(db)).toMatchObject({ enrollments: [{ courseIds: ["demo-ma-g"] }] });
    }),
  );

  it.effect("leaves what the student entered or took back in Noten meanwhile", () =>
    Effect.gen(function* () {
      const [entered, removed] = [yield* over, yield* over];

      yield* record(entered, { ...noted, courseIds: [Fixture.mathG] });
      yield* note(removed);
      yield* remove(removed, nextTerm);

      expect([yield* note(entered), yield* note(removed)]).toEqual([0, 0]);
      expect(stored(entered)).toMatchObject({ enrollments: [{ courseIds: ["demo-ma-g"] }] });
      expect(stored(removed)).toMatchObject({ enrollments: [{ courseIds: [] }] });
    }),
  );
});

describe("courseHistory.remove", () => {
  it.effect("empties a recorded term's courses and keeps its Jahrgang", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* summerMath(db);
      yield* yearOver(db);
      yield* record(db, winterRecord);
      yield* record(db, summerRecord);

      const writes = [yield* remove(db, term), yield* remove(db, term)];

      expect(writes).toEqual([1, 0]);
      expect(stored(db)).toEqual({
        enrollments: [summerRecorded, { ...winterRecorded, courseIds: [] }],
      });
    }),
  );

  it.effect("writes nothing for a term without an entry, and refuses one with a Kurswahl", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* yearOver(db);

      expect(yield* remove(db, term)).toBe(0);

      yield* enrolled(db, winter);
      yield* keep(db, winter);

      const error = yield* Effect.flip(remove(db, term));

      expect(error._tag).toBe("CourseHistory.KurswahlHeld");
      expect(stored(db)).toEqual({ enrollments: [winterRecorded] });
    }),
  );

  it.effect("refuses a grade that replays on the row after the removal arrived", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* yearOver(db);
      yield* record(db, winterRecord);
      yield* remove(db, term);

      const error = yield* Effect.flip(
        Fixture.run(db, Grade.record, {
          notebook,
          id: Grade.Id.make("6f1c2a9e-4b7d-4e21-9c3a-0d5e8f7a1b24"),
          courseId: Fixture.mathE,
          termId: term,
          kind: "Written",
          value: 12,
          date: Fixture.date("2026-09-18"),
        }),
      );

      expect(error).toBeInstanceOf(Grade.CourseNotChosen);
    }),
  );
});
