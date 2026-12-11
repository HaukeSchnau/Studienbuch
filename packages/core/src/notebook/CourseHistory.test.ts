import { describe, expect, it } from "@effect/vitest";
import { Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Course } from "../school/Course.ts";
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

const encodeArgs = Schema.encodeEffect(CourseHistory.keep.args);

/** Runs `keep` as an engine replays it, from its arguments' JSON, and counts the rows it writes. */
const keep = Effect.fn("CourseHistoryTest.keep")(function* (
  db: MemoryTx.Database,
  kept: CourseHistory.Kept,
) {
  const json = yield* encodeArgs({ notebook, ...kept });
  const { run } = yield* Sync.invoke(CourseHistory.keep, CourseHistory.keep.version, json);
  let writes = 0;

  const counted = (tx: Tx.Interface): Tx.Interface => ({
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
    { actor: "account-lena", writes: CourseHistory.keep.writes, location: "client" },
    Effect.flatMap(Tx.Service, (tx) => Effect.provideService(run, Tx.Service, counted(tx))),
  );

  return writes;
});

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

      // The student changed the winter's courses mid-term (Profil & Kurse bearbeiten).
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
