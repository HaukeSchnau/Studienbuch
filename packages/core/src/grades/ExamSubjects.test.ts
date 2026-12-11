import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Subject } from "../school/Subject.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { ExamSubjects } from "./ExamSubjects.ts";
import type { GradeRules } from "./GradeRules.ts";

const { notebook } = Fixture;

const math = Subject.Id.make("demo-ma");

const german = Subject.Id.make("demo-de");

const history = Subject.Id.make("demo-ge");

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, ExamSubjects.Row.name, ExamSubjects.id));

const mark = (
  db: MemoryTx.Database,
  subjectId: Subject.Id,
  examSubject: GradeRules.ExamSubject | null,
) => Fixture.run(db, ExamSubjects.choose, { notebook, subjectId, examSubject });

describe("examSubjects.choose", () => {
  it.effect("keeps both marks when two devices each set one, whichever replays second", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* mark(db, german, 2);
      yield* mark(db, math, 1);

      expect(stored(db)).toEqual({ p1: math, p2: german });
    }),
  );

  it.effect(
    "moves a subject to the other mark, and takes a mark from the subject that held it",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;

        yield* mark(db, math, 1);
        yield* mark(db, math, 4);

        expect(stored(db)).toEqual({ p4: math });

        yield* mark(db, german, 4);

        expect(stored(db)).toEqual({ p4: german });

        // The app before P3 marks through `mark`, which leaves P3 to P5 alone, as that app did.
        yield* Fixture.run(db, ExamSubjects.mark, { notebook, subjectId: german, examSubject: 1 });

        expect(stored(db)).toEqual({ p1: german, p4: german });
      }),
  );

  it.effect("unmarks a subject with null, and writes no row for it when there is none", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* mark(db, math, null);

      expect(stored(db)).toBeUndefined();

      yield* mark(db, math, 1);
      yield* mark(db, german, 2);
      yield* mark(db, math, null);

      expect(stored(db)).toEqual({ p2: german });
    }),
  );
});

describe("ExamSubjects.bySubject", () => {
  it("gives a subject under two marks its lowest, and leaves the other open", () => {
    // The app before P3 keeps p3 when it marks the same subject P1.
    expect(ExamSubjects.bySubject({ p1: math, p3: math, p4: history })).toEqual(
      new Map([
        [math, 1],
        [history, 4],
      ]),
    );
  });
});
