import type { Homework } from "@stu/core";
import type { ReplacedVersion } from "@stu/domain-ui/replaced/ReplacedCard";
import { ReplacedText } from "@stu/domain-ui/replaced/ReplacedText";

import { Versions } from "../replaced/Versions.ts";
import type { HomeworkState } from "./HomeworkState.ts";

// A homework's text or photo that this device replaced or deleted before anyone here saw it, for its
// card.

export * as HomeworkReplaced from "./HomeworkReplaced.ts";

type Photos = NonNullable<ReplacedVersion["photos"]>;

type Now = Pick<HomeworkState.Stored, "title" | "photos">;

/**
 * `now` is the homework as it is, absent once it is deleted. `photos` are those of the version that
 * was deleted whole, which comes back with any of its texts. `gone` tells those that neither this
 * device nor the server has any more.
 */
export const card = (
  { key, row }: Pick<Versions.Version<Homework.Row>, "key" | "row">,
  now: Now | undefined,
  photos: Photos,
  gone: (blob: string) => boolean = () => false,
): ReplacedVersion => {
  const [field] = key.part;
  const description = row.description === undefined ? [] : [row.description];
  const texts = [row.title, ...description];
  const sentence = ReplacedText.changed("homework");

  if (now === undefined) {
    return {
      about: `Gelöscht: ${row.title}`,
      sentence,
      texts,
      photos,
      ...ReplacedText.choices.deleted,
    };
  }

  if (field === undefined) {
    const lacking = photos.filter(({ blob }) => !now.photos.some((each) => each.blob === blob));
    const left = lacking.filter(({ blob }) => !gone(blob)).length;

    return {
      about: `Geändert: ${now.title}`,
      sentence,
      texts,
      photos: lacking,
      ...(left === 0 ? ReplacedText.choices.back : ReplacedText.addPhotos(left)),
    };
  }

  return {
    about: `${field === "title" ? "Hausaufgabe" : "Beschreibung"}: ${now.title}`,
    sentence: ReplacedText.text,
    texts: field === "title" ? [row.title] : description,
    ...ReplacedText.choices.text,
  };
};

/** Every replaced version of the notebook's homework, with its card. */
export const all = ({
  replaced,
  homework,
  gone,
}: Pick<HomeworkState.Reading, "replaced"> & {
  readonly homework: ReadonlyArray<Now & Pick<HomeworkState.Stored, "id">>;
  readonly gone?: (blob: string) => boolean;
}): ReadonlyArray<Versions.Shown> => {
  const byId = new Map(homework.map((each) => [each.id, each]));

  const photos = new Map(
    replaced.flatMap(({ key, row }) =>
      key.part.length === 0 ? [[key.id, row.attachments ?? []] as const] : [],
    ),
  );

  return Versions.cards(replaced, (version) =>
    card(version, byId.get(version.key.id), photos.get(version.key.id) ?? [], gone),
  );
};
