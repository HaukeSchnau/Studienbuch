import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Subject } from "../school/Subject.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { ExamSubjects } from "./ExamSubjects.ts";
import { GradeRules } from "./GradeRules.ts";

const { notebook } = Fixture;

const math = Subject.Id.make("demo-ma");

const german = Subject.Id.make("demo-de");

const history = Subject.Id.make("demo-ge");

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, ExamSubjects.Row.name, "exam-subjects"));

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

const enter = (db: MemoryTx.Database, subjectId: Subject.Id, points: number | null) =>
  Fixture.run(db, ExamSubjects.enterResult, { notebook, subjectId, points });

describe("examSubjects.enterResult", () => {
  it.effect(
    "keeps a result with its subject when the mark moves, and keeps every other result",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;

        yield* mark(db, math, 1);
        yield* mark(db, german, 2);
        yield* enter(db, math, 11);
        yield* enter(db, german, 0);
        yield* mark(db, math, 3);
        yield* enter(db, math, 12);

        expect(stored(db)).toEqual({ p2: german, p3: math, results: { [math]: 12, [german]: 0 } });

        yield* enter(db, german, null);

        expect(stored(db)).toEqual({ p2: german, p3: math, results: { [math]: 12 } });
      }),
  );

  it.effect("refuses a subject no mark names, as after another device unmarked it first", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      expect(yield* Effect.flip(enter(db, math, 11))).toEqual(
        ExamSubjects.NotExamSubject.make({ subjectId: math }),
      );

      yield* mark(db, math, 1);
      yield* enter(db, math, 11);
      yield* mark(db, math, null);

      expect(yield* Effect.flip(enter(db, math, 9))).toEqual(
        ExamSubjects.NotExamSubject.make({ subjectId: math }),
      );

      // Removing it still works, so no result stays out of the student's reach.
      yield* enter(db, math, null);

      expect(stored(db)).toEqual({ results: {} });
    }),
  );

  it.effect("refuses a value that isn't a whole number of points from 0 to 15", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* mark(db, math, 1);

      for (const points of [16, -1, 7.5]) {
        expect(yield* Effect.flip(enter(db, math, points))).toEqual(
          ExamSubjects.OffScale.make({ points }),
        );
      }

      expect(stored(db)).toEqual({ p1: math });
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

describe("ExamSubjects.ofFach", () => {
  const marks = new Map([["ma1", 1 as const]]);

  const kinds = new Map<string, Subject.Kind>([
    ["ma1", "Mathematics"],
    ["ma23", "Mathematics"],
    ["de", "German"],
  ]);

  it("finds the mark of a subject's Fach, and the subject that holds it", () => {
    expect(ExamSubjects.ofFach(marks, kinds, "ma1")).toEqual(
      Option.some({ subject: "ma1", examSubject: 1 }),
    );
    expect(ExamSubjects.ofFach(marks, kinds, "ma23")).toEqual(
      Option.some({ subject: "ma1", examSubject: 1 }),
    );
    expect(ExamSubjects.ofFach(marks, kinds, "de")).toEqual(Option.none());
    // A subject without a kind is a Fach of its own.
    expect(ExamSubjects.ofFach(marks, new Map(), "ma23")).toEqual(Option.none());
  });
});

describe("ExamSubjects.fixed", () => {
  const biology = Subject.Id.make("demo-bi");
  const marks = ExamSubjects.bySubject({ p1: math, p3: biology });
  const lower = { state: "DE-NI" as const };
  const kinds = new Map<string, Subject.Kind>();

  const courses = [
    { id: "bi-1", subjectId: biology },
    { id: "bi-2", subjectId: biology },
    { id: "ch-1", subjectId: Subject.Id.make("demo-ch") },
    { id: "ma-1", subjectId: math },
    { id: "ag", subjectId: undefined },
  ];

  it("keeps every course of a Prüfungsfach in the Qualifikationsphase, through Jahrgang 13", () => {
    for (const gradeLevel of [12, 13] as const) {
      expect(
        ExamSubjects.fixed(marks, kinds, GradeRules.forTerm(lower, gradeLevel), courses),
      ).toEqual(
        new Map([
          ["bi-1", 3],
          ["bi-2", 3],
          ["ma-1", 1],
        ]),
      );
    }
  });

  it("keeps none where Prüfungsfächer don't count: before Jahrgang 12, unmarked, or unknown rules", () => {
    expect(ExamSubjects.fixed(marks, kinds, GradeRules.forTerm(lower, 11), courses).size).toBe(0);
    expect(ExamSubjects.fixed(new Map(), kinds, GradeRules.forTerm(lower, 13), courses).size).toBe(
      0,
    );
    expect(ExamSubjects.fixed(marks, kinds, GradeRules.forTerm({}, 13), courses).size).toBe(0);
  });

  it("keeps a course of the Prüfungsfach's Fach under another subject, as MA23 for P1 on MA1", () => {
    const ma1 = Subject.Id.make("ma1");

    const ma23 = Subject.Id.make("ma23");

    const byKind = new Map<string, Subject.Kind>([
      [ma1, "Mathematics"],
      [ma23, "Mathematics"],
      [german, "German"],
    ]);

    const thirteen = [
      { id: "ma23-1", subjectId: ma23 },
      { id: "de-1", subjectId: german },
    ];

    expect(
      ExamSubjects.fixed(
        ExamSubjects.bySubject({ p1: ma1 }),
        byKind,
        GradeRules.forTerm(lower, 13),
        thirteen,
      ),
    ).toEqual(new Map([["ma23-1", 1]]));
    // Without a course of its Fach, the Prüfungsfach holds none, so the Kurswahl warns.
    expect(
      ExamSubjects.fixed(
        ExamSubjects.bySubject({ p1: ma1, p2: history }),
        byKind,
        GradeRules.forTerm(lower, 13),
        thirteen,
      ),
    ).toEqual(new Map([["ma23-1", 1]]));
  });
});
