import { describe, expect, it } from "@effect/vitest";
import { Refusal, Sync, Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Notebook } from "../notebook/Notebook.ts";
import { NotebookProfile } from "../notebook/NotebookProfile.ts";
import { Fixture } from "./Fixture.ts";

const { notebook } = Fixture;

/** A single-row table of the notebook, as `ExamSubjects` is. */
const Marks = Sync.table("Marks", {
  class: "encrypted",
  ids: "onePerSpace",
  fields: { p1: Schema.String },
  writableBy: { notebook: ["owner"] },
});

const Args = Schema.Struct({ notebook: Notebook.Id });

const mark = Sync.mutator("marks.set", {
  version: 1,
  args: Args,
  writes: [Marks],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Marks.set")(function* ({ notebook }) {
    const id = Sync.idIn(Marks, notebook);

    yield* (yield* Tx.Service).insert(Marks, notebook, id, { p1: "demo-ma" });
  }),
});

/** The first `ExamSubjects`, under the notebook's id, which overwrote Tom's profile on the server. */
const markUnderNotebook = Sync.mutator("marks.setUnderNotebook", {
  version: 1,
  args: Args,
  writes: [Marks],
  spaces: (args) => [args.notebook],
  run: Effect.fn("Marks.setUnderNotebook")(function* ({ notebook }) {
    // @ts-expect-error only the table's scheme makes its ids, and the notebook's is the profile's
    yield* (yield* Tx.Service).insert(Marks, notebook, notebook, { p1: "demo-ma" });
  }),
});

describe("MemoryTx", () => {
  it.effect("refuses an encrypted row under the id of another encrypted table's row", () =>
    Effect.gen(function* () {
      const db = yield* Fixture.make;

      const refused = yield* Effect.flip(Fixture.run(db, markUnderNotebook, { notebook }));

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

      yield* Fixture.run(db, mark, { notebook });

      expect(db.stored(notebook, Marks.name, "marks")).toEqual(Option.some({ p1: "demo-ma" }));
    }),
  );
});
