/**
 * Phones and the server hold rows and queued commands written by every earlier version, so a
 * version may only add. To raise `Studienbuch.version`, save the snapshot that the failing test
 * prints as `schema.v<version>.json` and import it below.
 */
import { describe, expect, expectTypeOf, it } from "@effect/vitest";
import { Evolution, type Protocol, type Refusal, Sync, type Tx } from "@stu/sync";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type { Absence } from "../absences/Absence.ts";
import type { ExamSubjects } from "../grades/ExamSubjects.ts";
import type { Grade } from "../grades/Grade.ts";
import { Homework } from "../homework/Homework.ts";
import type { CourseHistory } from "../notebook/CourseHistory.ts";
import type { Enrollment } from "../notebook/Enrollment.ts";
import { Notebook } from "../notebook/Notebook.ts";
import { Studienbuch } from "./Studienbuch.ts";
import v1 from "./schema.v1.json" with { type: "json" };
import v2 from "./schema.v2.json" with { type: "json" };
import v3 from "./schema.v3.json" with { type: "json" };
import v4 from "./schema.v4.json" with { type: "json" };
import v5 from "./schema.v5.json" with { type: "json" };
import v6 from "./schema.v6.json" with { type: "json" };
import v7 from "./schema.v7.json" with { type: "json" };
import v8 from "./schema.v8.json" with { type: "json" };
import v9 from "./schema.v9.json" with { type: "json" };
import v10 from "./schema.v10.json" with { type: "json" };
import v11 from "./schema.v11.json" with { type: "json" };
import v12 from "./schema.v12.json" with { type: "json" };
import v13 from "./schema.v13.json" with { type: "json" };
import v14 from "./schema.v14.json" with { type: "json" };
import v15 from "./schema.v15.json" with { type: "json" };
import v16 from "./schema.v16.json" with { type: "json" };
import v17 from "./schema.v17.json" with { type: "json" };
import v18 from "./schema.v18.json" with { type: "json" };
import v19 from "./schema.v19.json" with { type: "json" };
import v20 from "./schema.v20.json" with { type: "json" };
import v21 from "./schema.v21.json" with { type: "json" };
import v22 from "./schema.v22.json" with { type: "json" };
import v23 from "./schema.v23.json" with { type: "json" };
import v24 from "./schema.v24.json" with { type: "json" };
import v25 from "./schema.v25.json" with { type: "json" };

const Document = Schema.Struct({
  dialect: Schema.Literal("draft-2020-12"),
  schema: Schema.Record(Schema.String, Schema.Json),
  definitions: Schema.Record(Schema.String, Schema.Record(Schema.String, Schema.Json)),
});

const Snapshot = Schema.Struct({
  schema: Schema.Int,
  tables: Schema.Record(
    Schema.String,
    Schema.Struct({
      class: Schema.Literals(["readable", "encrypted"]),
      fields: Schema.Record(Schema.String, Document),
      required: Schema.Array(Schema.String),
    }),
  ),
  mutators: Schema.Record(Schema.String, Document),
});

const decodeSnapshot = Schema.decodeUnknownEffect(Snapshot);

const committed = Effect.forEach(
  [
    v1,
    v2,
    v3,
    v4,
    v5,
    v6,
    v7,
    v8,
    v9,
    v10,
    v11,
    v12,
    v13,
    v14,
    v15,
    v16,
    v17,
    v18,
    v19,
    v20,
    v21,
    v22,
    v23,
    v24,
    v25,
  ],
  (snapshot) => decodeSnapshot(snapshot),
  {
    concurrency: 1,
  },
);

const toJson = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));

const current = Evolution.snapshot(Studienbuch.schema);

describe("Studienbuch.schema", () => {
  it("keeps every rule of the definition API", () => {
    const failure = Result.match(Sync.validate(Studienbuch.schema), {
      onSuccess: () => null,
      onFailure: ({ reason, subject }) => ({ reason, subject }),
    });

    expect(failure).toBeNull();
  });

  it.effect("matches the committed snapshot of its version", () =>
    Effect.gen(function* () {
      const recorded = (yield* committed).find(({ schema }) => schema === Studienbuch.version);

      expect(
        recorded,
        `schema.v${Studienbuch.version}.json is missing: ${yield* toJson(current)}`,
      ).toBeDefined();
      expect(current, "a changed schema needs a new version").toEqual(recorded);
    }),
  );

  it.effect("breaks no earlier version", () =>
    Effect.gen(function* () {
      const previous = yield* committed;

      expect(previous.flatMap((snapshot) => Evolution.breakingChanges(snapshot, current))).toEqual(
        [],
      );
    }),
  );
});

/** A refusal and a mutator that no module has yet, such as a later table's. */
class Invalid extends Schema.TaggedError<Invalid, { readonly brand: unique symbol }>()(
  "Signature.Invalid",
  {},
) {}

const addSignature = Sync.mutator("signature.add", {
  version: 1,
  args: Schema.Struct({ notebook: Notebook.Id }),
  error: Invalid,
  writes: [Homework.Row],
  spaces: (args) => [args.notebook],
  run: () => Effect.void,
});

describe("Studienbuch.RefusalTag", () => {
  it("is the tags of every refusal a command can end with: the mutators', Tx's and the engine's", () => {
    expectTypeOf<Studienbuch.RefusalTag>().toEqualTypeOf<
      | Homework.NotFound["_tag"]
      | Homework.TooManyPhotos["_tag"]
      | Grade.Refusal["_tag"]
      | Absence.Refusal["_tag"]
      | ExamSubjects.Refusal["_tag"]
      | Enrollment.Refusal["_tag"]
      | CourseHistory.Refusal["_tag"]
      | Tx.Refused["_tag"]
      | Refusal.Engine["_tag"]
      | Refusal.Device["_tag"]
      | Protocol.DeviceRevoked["_tag"]
    >();
  });

  it("gains the tags of a mutator added to the list", () => {
    expectTypeOf<
      Sync.RefusalTag<[...typeof Studienbuch.mutators, typeof addSignature]>
    >().toEqualTypeOf<Studienbuch.RefusalTag | "Signature.Invalid">();
  });
});
