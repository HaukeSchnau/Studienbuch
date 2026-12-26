import type { Homework } from "@stu/core";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import { ReplacedText } from "@stu/domain-ui/replaced/ReplacedText";

import { Versions } from "../replaced/Versions.ts";
import type { HomeworkState } from "./HomeworkState.ts";

// A homework's text that this device replaced or deleted before anyone here saw it, for its card.

export * as HomeworkReplaced from "./HomeworkReplaced.ts";

/** `title` is the homework's now, absent once it is deleted. */
export const card = (
  { key, row }: Pick<Versions.Version<Homework.Row>, "key" | "row">,
  title: string | undefined,
): ReplacedVersion => {
  const [field] = key.part;
  const description = row.description === undefined ? [] : [row.description];

  if (title === undefined || field === undefined) {
    return {
      about: title === undefined ? `Gelöscht: ${row.title}` : `Geändert: ${title}`,
      sentence: ReplacedText.changed("homework"),
      texts: [row.title, ...description],
      ...ReplacedText.choices[title === undefined ? "deleted" : "back"],
    };
  }

  return {
    about: `${field === "title" ? "Hausaufgabe" : "Beschreibung"}: ${title}`,
    sentence: ReplacedText.text,
    texts: field === "title" ? [row.title] : description,
    ...ReplacedText.choices.text,
  };
};

/** Every replaced version of the notebook's homework, with its card. */
export const all = ({
  replaced,
  homework,
}: Pick<HomeworkState.Reading, "replaced"> & {
  readonly homework: ReadonlyArray<Pick<HomeworkState.Stored, "id" | "title">>;
}): ReadonlyArray<Versions.Shown> => {
  const titles = new Map(homework.map((each) => [each.id, each.title]));

  return Versions.cards(replaced, (version) => card(version, titles.get(version.key.id)));
};
