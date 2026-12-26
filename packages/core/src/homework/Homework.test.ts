import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Fixture } from "../testing/Fixture.ts";
import type { MemoryTx } from "../testing/MemoryTx.ts";
import { Homework } from "./Homework.ts";

const { date, notebook } = Fixture;

const id = Homework.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427");

const created = {
  notebook,
  id,
  courseId: Fixture.mathE,
  title: Homework.Title.make("Aufgaben 3 bis 5"),
  dueOn: date("2026-11-03"),
};

const stored = (db: MemoryTx.Database) =>
  Option.getOrUndefined(db.stored(notebook, Homework.Row.name, id));

/** A database where Lena chose MA-E and DE and holds one homework. */
const withHomework = Effect.gen(function* () {
  const db = yield* Fixture.make;

  yield* Fixture.enroll(db, [Fixture.mathE, Fixture.german]);
  yield* Fixture.run(db, Homework.create, created);

  return db;
});

const isId = Schema.is(Homework.Id);

describe("homework.create", () => {
  it.effect("adds homework for a course of one of the notebook's enrollments", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      expect(stored(db)).toEqual({
        courseId: "demo-ma-e",
        title: "Aufgaben 3 bis 5",
        dueOn: "2026-11-03",
      });
    }),
  );

  it.effect("keeps a description it is given", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;
      const description = Homework.Description.make("Seite 42, nur die geraden");

      yield* Fixture.enroll(db, [Fixture.mathE]);
      yield* Fixture.run(db, Homework.create, { ...created, description });

      expect(stored(db)).toMatchObject({ description: "Seite 42, nur die geraden" });
    }),
  );

  // The device checked its own course choice, which the server may refuse later. The replay that
  // follows mustn't take the homework and what the student typed with it.
  it.effect(
    "adds homework for a course no enrollment lists, as once a course choice is refused",
    () =>
      Effect.gen(function* () {
        const db = yield* Fixture.make;
        const description = Homework.Description.make("Seite 42, nur die geraden");

        yield* Fixture.enroll(db, [Fixture.mathG]);
        yield* Fixture.run(db, Homework.create, { ...created, description });

        expect(stored(db)).toMatchObject({
          courseId: "demo-ma-e",
          description: "Seite 42, nur die geraden",
        });
      }),
  );

  it("takes random ids only, which tell the server nothing about when a row was made", () => {
    expect(isId("1b4e28ba-2fa1-41d2-883f-0016d3cca427")).toBe(true);
    expect(isId("019a2f4e-8b1c-7d3e-9f00-1234567890ab")).toBe(false);
  });
});

describe("homework.update", () => {
  it.effect("changes the fields it is given and keeps the rest, also a newer app's field", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      yield* Fixture.enroll(db, [Fixture.mathE, Fixture.german]);
      yield* db.seed(notebook, Homework.Row, id, {
        courseId: "demo-ma-e",
        title: "Aufgaben 3 bis 5",
        dueOn: "2026-11-03",
        photos: [{ hash: "abc", type: "image/jpeg" }],
      });

      yield* Fixture.run(db, Homework.update, {
        notebook,
        id,
        courseId: Fixture.german,
        title: Homework.Title.make("Gedicht lernen"),
      });

      expect(stored(db)).toEqual({
        courseId: "demo-de-11.2",
        title: "Gedicht lernen",
        dueOn: "2026-11-03",
        photos: [{ hash: "abc", type: "image/jpeg" }],
      });
    }),
  );

  it.effect("removes the description when given null", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;
      const description = Homework.Description.make("Seite 42");

      yield* Fixture.run(db, Homework.update, { notebook, id, description });
      expect(stored(db)).toMatchObject({ description: "Seite 42" });

      yield* Fixture.run(db, Homework.update, { notebook, id, description: null });
      expect(stored(db)).not.toHaveProperty("description");
    }),
  );

  it.effect("still edits homework of a course the student dropped, given that same course", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* Fixture.enroll(db, [Fixture.german]);
      yield* Fixture.run(db, Homework.update, {
        notebook,
        id,
        courseId: Fixture.mathE,
        title: Homework.Title.make("Aufgaben 3 bis 6"),
      });

      expect(stored(db)).toMatchObject({ courseId: "demo-ma-e", title: "Aufgaben 3 bis 6" });
    }),
  );

  it.effect("refuses homework that is gone", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;
      const error = yield* Effect.flip(Fixture.run(db, Homework.update, { notebook, id }));

      expect(error).toBeInstanceOf(Homework.NotFound);
      expect(error).toMatchObject({ id });
    }),
  );

  // As for a new homework: a course choice the server refuses after the edit mustn't take it.
  it.effect("moves homework to a course no enrollment lists, with the rest of the edit", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;
      const description = Homework.Description.make("Nur die geraden");

      yield* Fixture.run(db, Homework.update, {
        notebook,
        id,
        courseId: Fixture.mathG,
        description,
      });

      expect(stored(db)).toMatchObject({ courseId: "demo-ma-g", description: "Nur die geraden" });
    }),
  );
});

describe("homework.setDone", () => {
  it.effect("marks homework done, and reopens it without a date", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* Fixture.run(db, Homework.setDone, { notebook, id, doneOn: date("2026-11-02") });
      expect(stored(db)).toMatchObject({ doneOn: "2026-11-02" });

      yield* Fixture.run(db, Homework.setDone, { notebook, id });
      expect(stored(db)).not.toHaveProperty("doneOn");
    }),
  );

  it.effect("refuses homework that is gone", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      const error = yield* Effect.flip(
        Fixture.run(db, Homework.setDone, { notebook, id, doneOn: date("2026-11-02") }),
      );

      expect(error).toBeInstanceOf(Homework.NotFound);
      expect(error).toMatchObject({ id });
    }),
  );
});

describe("homework.delete", () => {
  it.effect("deletes homework, and deleting it again succeeds", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* Fixture.run(db, Homework.delete, { notebook, id });
      yield* Fixture.run(db, Homework.delete, { notebook, id });

      expect(stored(db)).toBeUndefined();
    }),
  );
});

describe("a homework's photos", () => {
  const photo = (digit: string) => ({
    blob: digit.repeat(64),
    key: "k".repeat(43),
    type: "image/jpeg",
    width: 2048,
    height: 1536,
  });

  const add = (db: MemoryTx.Database, digit: string) =>
    Fixture.run(db, Homework.addPhoto, { notebook, id, photo: photo(digit) });

  const remove = (db: MemoryTx.Database, digit: string) =>
    Fixture.run(db, Homework.removePhoto, { notebook, id, blob: digit.repeat(64) });

  it.effect("join it in order, each once, and an edit keeps them", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* add(db, "a");
      yield* add(db, "b");
      yield* add(db, "a");
      yield* Fixture.run(db, Homework.update, {
        notebook,
        id,
        title: Homework.Title.make("Aufgaben 3 bis 6"),
      });

      expect(stored(db)).toMatchObject({
        title: "Aufgaben 3 bis 6",
        attachments: [photo("a"), photo("b")],
      });
    }),
  );

  it.effect("are four at most", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      for (const digit of ["1", "2", "3", "4"]) yield* add(db, digit);
      const error = yield* Effect.flip(add(db, "5"));

      expect(error).toBeInstanceOf(Homework.TooManyPhotos);
      // One of the four, sent again, is no fifth.
      yield* add(db, "2");
      expect(stored(db)).toMatchObject({ attachments: ["1", "2", "3", "4"].map(photo) });
    }),
  );

  it.effect("go one by one, and the last takes the field along", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* add(db, "a");
      yield* add(db, "b");
      yield* remove(db, "a");
      yield* remove(db, "a");
      expect(stored(db)).toMatchObject({ attachments: [photo("b")] });

      yield* remove(db, "b");
      expect(stored(db)).not.toHaveProperty("attachments");
    }),
  );

  it.effect("can't join a homework that is gone, and leave it without an error", () =>
    Effect.gen(function* () {
      const db = yield* withHomework;

      yield* Fixture.run(db, Homework.delete, { notebook, id });

      expect(yield* Effect.flip(add(db, "a"))).toBeInstanceOf(Homework.NotFound);
      yield* remove(db, "a");
      expect(stored(db)).toBeUndefined();
    }),
  );
});
