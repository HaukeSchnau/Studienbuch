import { assert, describe, it } from "@effect/vitest";

import { Subject } from "./Subject.ts";

const subject = (shortName: string, name = "Mathematik") => ({ shortName, name });

describe("Subject.letters", () => {
  it.each([
    {
      name: "leave out the number, which WebUntis counts courses with",
      rows: ["MA1", "MA23", "MA"],
    },
    { name: "are the same in either case, as IGS writes eA and gA courses", rows: ["BI1", "bi2"] },
    { name: "leave out what stands before the number", rows: ["ma 1", " MA2 ", "MA-3", "MA_4"] },
  ])("$name", ({ rows }) => {
    assert.strictEqual(new Set(rows.map((each) => Subject.letters(subject(each)))).size, 1);
  });

  it("tell subjects apart whose long names are one, and take the long name without a short one", () => {
    const rows = [
      subject("SP1", "Sport"),
      subject("st1", "Sport"),
      subject("", "Sport"),
      subject("7", "Kochen"),
    ];

    assert.deepStrictEqual(rows.map(Subject.letters), ["sp", "st", "sport", "kochen"]);
  });
});

describe("Subject.sharedName", () => {
  it.each([
    { rows: ["Mathematik"], shown: "Mathematik" },
    { rows: ["Mathematik 23", "Mathematik 1"], shown: "Mathematik" },
    { rows: ["Mathematik - 1", "Mathematik"], shown: "Mathematik" },
    { rows: ["Mathematik erhöht", "Mathematik"], shown: "Mathematik" },
    { rows: ["Mathematik", "Mathe"], shown: "Mathe" },
    { rows: ["Seminarfach Klima", "Seminarfach Film"], shown: "Seminarfach" },
    { rows: ["Theater", "Informatik"], shown: "WPK" },
    { rows: ["2"], shown: "2" },
  ])("$rows is shown as $shown, in any order", ({ rows, shown }) => {
    const subjects = rows.map((name, index) => ({ name, shortName: `wpk${String(index + 1)}` }));

    assert.deepStrictEqual(
      [Subject.sharedName(subjects), Subject.sharedName([...subjects].reverse())],
      [shown, shown],
    );
  });
});
