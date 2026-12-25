import { expect, it } from "@effect/vitest";
import { CivilTime, Course, Homework } from "@stu/core";
import * as Schema from "effect/Schema";

import { HomeworkReplaced } from "./HomeworkReplaced.ts";

const row: Homework.Row = {
  courseId: Course.Id.make("de"),
  title: Homework.Title.make("Aufsatz"),
  description: Homework.Description.make("Quellen: Kapitel 3 und 4"),
  dueOn: Schema.decodeSync(CivilTime.PlainDate)("2027-01-11"),
};

// The card names the homework as it is now, and shows only what was replaced.
it.each([
  [["description"], "Aufsatz bis Montag", "Beschreibung: Aufsatz bis Montag", [row.description]],
  [["title"], "Aufsatz bis Montag", "Hausaufgabe: Aufsatz bis Montag", [row.title]],
  [[], undefined, "Gelöscht: Aufsatz", [row.title, row.description]],
  [["description"], undefined, "Gelöscht: Aufsatz", [row.title, row.description]],
  [[], "Aufsatz", "Geändert: Aufsatz", [row.title, row.description]],
])("the version at %j of a homework now called %s", (part, title, about, texts) => {
  const key = { space: "nb-lena", table: Homework.Row.name, id: "hw-1", part, at: 0 };
  const card = HomeworkReplaced.card({ key, row }, title);

  expect([card.about, card.texts]).toEqual([about, texts]);
});

// Both were replaced by one edit, so either brings back the homework with both.
it("a deleted homework has one card for its title and its description, which acts on both", () => {
  const versions = [["title"], ["description"]].map((part, at) => ({
    key: { space: "nb-lena", table: Homework.Row.name, id: "hw-1", part, at },
    row,
  }));

  const parts = (homework: ReadonlyArray<{ readonly id: string; readonly title: string }>) =>
    HomeworkReplaced.all({ replaced: versions, homework }).map((shown) =>
      shown.versions.map(({ key }) => key.part[0]),
    );

  expect(parts([])).toEqual([["title", "description"]]);
  expect(parts([{ id: "hw-1", title: "Aufsatz" }])).toEqual([["title"], ["description"]]);
});
