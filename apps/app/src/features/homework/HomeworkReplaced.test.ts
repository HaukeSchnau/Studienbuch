import { expect, it } from "@effect/vitest";
import { CivilTime, Course, Homework } from "@stu/core";
import { SealedBlob } from "@stu/e2ee";
import * as Schema from "effect/Schema";

import { HomeworkReplaced } from "./HomeworkReplaced.ts";

const row: Homework.Row = {
  courseId: Course.Id.make("de"),
  title: Homework.Title.make("Aufsatz"),
  description: Homework.Description.make("Quellen: Kapitel 3 und 4"),
  dueOn: Schema.decodeSync(CivilTime.PlainDate)("2027-01-11"),
};

const titled = (title: string) => ({ title, photos: [] });

// The card names the homework as it is now, and shows only what was replaced.
it.each([
  [["description"], "Aufsatz bis Montag", "Beschreibung: Aufsatz bis Montag", [row.description]],
  [["title"], "Aufsatz bis Montag", "Hausaufgabe: Aufsatz bis Montag", [row.title]],
  [[], undefined, "Gelöscht: Aufsatz", [row.title, row.description]],
  [["description"], undefined, "Gelöscht: Aufsatz", [row.title, row.description]],
  [[], "Aufsatz", "Geändert: Aufsatz", [row.title, row.description]],
])("the version at %j of a homework now called %s", (part, title, about, texts) => {
  const key = { space: "nb-lena", table: Homework.Row.name, id: "hw-1", part, at: 0 };
  const now = title === undefined ? undefined : titled(title);
  const card = HomeworkReplaced.card({ key, row }, now, []);

  expect([card.about, card.texts]).toEqual([about, texts]);
});

const photo = (letter: string) => ({
  blob: SealedBlob.Hash.make(letter.repeat(64)),
  key: SealedBlob.Key.make("k".repeat(43)),
  type: "image/jpeg",
  width: 1536,
  height: 2048,
});

// A photo a delete took along unseen would otherwise go with "So lassen", without a word about it.
it.each([
  { homework: "gone", photos: undefined, shown: "ab", take: "Wiederherstellen" },
  { homework: "back without them", photos: [], shown: "ab", take: "Fotos wieder hinzufügen" },
  { homework: "back with one", photos: ["b"], shown: "a", take: "Foto wieder hinzufügen" },
  { homework: "back with both", photos: ["a", "b"], shown: "", take: undefined },
  // The server has the photo no more, and neither has this device: a press could add nothing.
  {
    homework: "back, one gone",
    photos: [],
    gone: "a",
    shown: "ab",
    take: "Foto wieder hinzufügen",
  },
  { homework: "back, both gone", photos: [], gone: "ab", shown: "ab", take: undefined },
])("the card of a deleted homework that is $homework shows the photos it lacks", (expected) => {
  const version = (part: ReadonlyArray<string>, attachments: Homework.Row["attachments"]) => ({
    key: { space: "nb-lena", table: Homework.Row.name, id: "hw-1", part, at: part.length },
    row: { ...row, attachments },
  });

  const now =
    expected.photos === undefined
      ? []
      : [{ id: "hw-1", title: "Aufsatz", photos: expected.photos.map(photo) }];

  const cards = HomeworkReplaced.all({
    // A text of it was replaced before, whose card holds no photos.
    replaced: [version([], [photo("a"), photo("b")]), version(["title"], undefined)],
    homework: now,
    gone: (blob) => expected.gone?.includes(blob.slice(0, 1)) === true,
  });

  expect(
    cards.map(({ card }) => [(card.photos ?? []).map(({ blob }) => blob[0]).join(""), card.take]),
  ).toEqual([
    [expected.shown, expected.take],
    ...(now.length === 0 ? [] : [["", "Den anderen Text nehmen"]]),
  ]);
});

// Both were replaced by one edit, so either brings back the homework with both.
it("a deleted homework has one card for its title and its description, which acts on both", () => {
  const versions = [["title"], ["description"]].map((part, at) => ({
    key: { space: "nb-lena", table: Homework.Row.name, id: "hw-1", part, at },
    row,
  }));

  const parts = (homework: Parameters<typeof HomeworkReplaced.all>[0]["homework"]) =>
    HomeworkReplaced.all({ replaced: versions, homework }).map((shown) =>
      shown.versions.map(({ key }) => key.part[0]),
    );

  expect(parts([])).toEqual([["title", "description"]]);
  expect(parts([{ id: "hw-1", ...titled("Aufsatz") }])).toEqual([["title"], ["description"]]);
});
