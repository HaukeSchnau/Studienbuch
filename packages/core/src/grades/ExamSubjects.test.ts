import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Subject } from "../school/Subject.ts";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { ExamSubjects } from "./ExamSubjects.ts";

const { notebook } = Fixture;

const math = Subject.Id.make("demo-ma");

const german = Subject.Id.make("demo-de");

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, ExamSubjects.Row.name, ExamSubjects.id));

const mark = (db: MemoryTx.Database, subjectId: Subject.Id, examSubject: 1 | 2 | null) =>
  Fixture.run(db, ExamSubjects.mark, { notebook, subjectId, examSubject });

describe("examSubjects.mark", () => {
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
        yield* mark(db, math, 2);

        expect(stored(db)).toEqual({ p2: math });

        yield* mark(db, german, 2);

        expect(stored(db)).toEqual({ p2: german });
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
