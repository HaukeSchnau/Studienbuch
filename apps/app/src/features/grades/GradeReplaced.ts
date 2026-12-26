import type { Grade } from "@stu/core";
import { GradeText } from "@stu/domain-ui/grade/GradeText";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import { ReplacedText } from "@stu/domain-ui/replaced/ReplacedText";

import { Versions } from "../replaced/Versions.ts";
import type { Gradebook } from "./Gradebook.ts";
import type { GradesState } from "./GradesState.ts";

// A grade's note that this device replaced or deleted before anyone here saw it, for its card.

export * as GradeReplaced from "./GradeReplaced.ts";

export const card = (
  { key, row }: Pick<Versions.Version<Grade.Row>, "key" | "row">,
  { grades, courses }: Pick<Gradebook.Source, "grades" | "courses">,
): ReplacedVersion => {
  const grade = grades.find((each) => each.id === key.id);
  const subject = courses.get(row.courseId)?.subject ?? "ein früherer Kurs";
  const texts = row.note === undefined ? [] : [row.note];

  if (grade === undefined || key.part.length === 0) {
    return {
      about: `${grade === undefined ? "Gelöscht" : "Geändert"}: ${subject}, ${GradeText.value(row.value)}`,
      sentence: ReplacedText.changed("grade"),
      texts,
      ...ReplacedText.choices[grade === undefined ? "deleted" : "back"],
    };
  }

  return {
    about: `Thema: ${GradeText.title(grade)}, ${subject}`,
    sentence: ReplacedText.text,
    texts,
    ...ReplacedText.choices.text,
  };
};

/** Every replaced version of the notebook's grades, with its card. */
export const all = (reading: GradesState.Reading): ReadonlyArray<Versions.Shown> =>
  Versions.cards(reading.replaced, (version) => card(version, reading));
