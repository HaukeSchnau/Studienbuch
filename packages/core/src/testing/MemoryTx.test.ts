import { describe, expect, it } from "@effect/vitest";
import { Refusal, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notebook } from "../notebook/Notebook.ts";
import { NotebookProfile } from "../notebook/NotebookProfile.ts";
import { Fixture } from "./Fixture.ts";

const { notebook } = Fixture;

/** A single-row encrypted table, as `ExamSubjects` was before it got an id of its own. */
const Marks = Sync.table("Marks", {
  class: "encrypted",
  fields: { p1: Schema.String },
  writableBy: { notebook: ["owner"] },
});

const mark = Sync.mutator("marks.set", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id, id: Schema.String }),
  writes: [Marks],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Marks.set")(function* (args) {
    yield* (yield* Tx.Service).insert(Marks, args.notebook, args.id, { p1: "demo-ma" });
  }),
});

describe("MemoryTx", () => {
  it.effect("refuses an encrypted row under the id of another encrypted table's row", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      const refused = yield* Effect.flip(Fixture.run(db, mark, { notebook, id: notebook }));

      expect(refused).toEqual(
        Refusal.IdTaken.make({
          space: notebook,
          id: notebook,
          table: Marks.name,
          heldBy: NotebookProfile.Row.name,
        }),
      );
      expect(db.stored(notebook, Marks.name, notebook)).toEqual(Option.none());
      expect(db.stored(notebook, NotebookProfile.Row.name, notebook)).toEqual(
        Option.some({ displayName: "Lena", adult: false }),
      );

      yield* Fixture.run(db, mark, { notebook, id: "marks" });

      expect(db.stored(notebook, Marks.name, "marks")).toEqual(Option.some({ p1: "demo-ma" }));
    }),
  );
});
