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
  it("counts each field's words beside changed and planned lessons, and nothing that is no word", () => {
    const { lessons, classWeeks, fields } = WrittenBeside.count([
      lesson({ notesAll: words, statusDetail: "ANY" }),
      lesson({ notesAll: words, lessonInfo: words, status: "CANCELLED" }),
      lesson({ texts: [{ type: "INFO", text: words }], status: "CHANGED" }),
      lesson({ position2: [position("SUBJECT", "MA"), position("INFO", words)] }),
      lesson({ notesAll: " - ", lessonInfo: "lc", texts: [{ type: "INFO", text: "" }] }),
    ]);

    assert.deepStrictEqual(
      { lessons, classWeeks, fields },
      {
        lessons: { changed: 2, planned: 3 },
        classWeeks: 1,
        fields: {
          notesAll: { changed: 1, planned: 1, fullWeeks: 0 },
          lessonInfo: { ...none, changed: 1 },
          texts: { ...none, changed: 1 },
          info: { ...none, planned: 1 },
          statusDetail: { ...none, planned: 1 },
        },
      },
    );
  });

  it("counts the class weeks where a field stands beside every lesson", () => {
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
