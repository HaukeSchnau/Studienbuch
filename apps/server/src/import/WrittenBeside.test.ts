import type { TimetableEntry } from "@schnau/webuntis-api/schemas";
import { assert, describe, it } from "@effect/vitest";
import { WrittenBeside } from "./WrittenBeside.ts";

const position = (type: string, shortName: string) => ({
  current: {
    type,
    status: "REGULAR",
    shortName,
    longName: shortName,
    displayName: shortName,
    displayNameLabel: null,
  },
  removed: null,
});

/** A lesson of teacher `LC` in week 45, in class 1 unless `classIds` says otherwise. */
const lesson = (
  changes: Partial<TimetableEntry> = {},
  classIds: ReadonlyArray<number> = [1],
): WrittenBeside.Row => ({
  week: "2026-W45",
  classIds,
  entry: {
    ids: [1],
    duration: { start: "2026-11-02T08:00", end: "2026-11-02T09:30" },
    type: "NORMAL_TEACHING_PERIOD",
    status: "REGULAR",
    layoutStartPosition: 0,
    layoutWidth: 1000,
    layoutGroup: 0,
    color: "#ffffff",
    notesAll: null,
    icons: [],
    position1: [position("TEACHER", "LC")],
    position2: null,
    position3: null,
    position4: null,
    texts: [],
    lessonText: null,
    lessonInfo: null,
    substitutionText: null,
    ...changes,
  },
});

const words = "Bücher mitbringen";
const none = { changed: 0, planned: 0, fullWeeks: 0 };

describe("WrittenBeside", () => {
  it("counts each field's words beside changed and planned rows, and nothing that is no word", () => {
    const hidden = { ...position("INFO", "").current, displayNameLabel: words };

    const { rows, classWeeks, fields } = WrittenBeside.count([
      lesson({ notesAll: words, statusDetail: "ANY", name: words }),
      lesson({ notesAll: words, lessonInfo: words, status: "CANCELLED" }),
      lesson({ position2: [position("SUBJECT", "MA"), position("INFO", words)] }),
      lesson({ position2: [{ current: null, removed: hidden }], status: "CHANGED" }),
      lesson({ notesAll: " - ", lessonInfo: "lc", texts: [{ type: "INFO", text: "" }] }),
    ]);

    assert.deepStrictEqual(
      { rows, classWeeks, fields },
      {
        rows: { changed: 2, planned: 3 },
        classWeeks: 1,
        fields: {
          notesAll: { changed: 1, planned: 1, fullWeeks: 0 },
          lessonInfo: { ...none, changed: 1 },
          info: { ...none, changed: 1, planned: 1 },
          statusDetail: { ...none, planned: 1 },
          name: { ...none, planned: 1 },
        },
      },
    );
  });

  it("tells the kinds of texts apart, without a type that is no code or a text the row has already", () => {
    const { fields } = WrittenBeside.count([
      lesson({
        status: "CANCELLED",
        substitutionText: "Entfall",
        notesAll: "entfall ",
        texts: [
          { type: "SUBSTITUTION_TEXT", text: "Entfall" },
          { type: "LESSON_TEXT", text: words },
          { type: "von Wiebke", text: words },
        ],
      }),
    ]);

    const used = Object.entries(fields).filter(([, { changed }]) => changed > 0);

    assert.deepStrictEqual(
      used.map(([field]) => field),
      ["texts LESSON_TEXT", "texts other"],
    );
  });

  it("counts the class weeks where a field stands beside every row", () => {
    const { classWeeks, fields } = WrittenBeside.count([
      // A Kopplung of classes 1 and 2, and a lesson of class 1 alone without words.
      lesson({ lessonInfo: words }, [1, 2]),
      lesson({}, [1]),
      { ...lesson({ lessonInfo: words }, [1]), week: "2026-W46" },
    ]);

    assert.deepStrictEqual(
      [classWeeks, fields.lessonInfo],
      [3, { changed: 0, planned: 2, fullWeeks: 2 }],
    );
  });
});
