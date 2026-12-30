import { CourseHistory, Homework, NotebookProfile } from "@stu/core";
import { Attachments } from "@stu/sync";
import { SyncClient, type Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { RefusedEntries } from "../refusals/RefusedEntries.ts";

// What a refused change was, in one line for its card, built from the command's stored arguments
// and the titles the device still holds (sync.md, "Refusals stay visible").

export * as Refused from "./Refused.ts";

// The fields a line names, from any of the notebook's mutators. Each is optional, so an argument
// shape from an older or newer app still gives a line. The mutators' JSON codec stores an absent
// field as `null`, so this reads them with the same codec.
const decodeArgs = Schema.decodeUnknownOption(
  Schema.toCodecJson(
    Schema.Struct({
      id: Schema.optional(Schema.String),
      title: Schema.optional(Schema.String),
      doneOn: Schema.optional(Schema.String),
      description: Schema.optional(Schema.String),
      displayName: Schema.optional(Schema.String),
    }),
  ),
);

const about = (verb: string, title: string | undefined) =>
  `${verb}: ${title ?? "eine Hausaufgabe"}`;

/** "Abgehakt: Vocabulary Unit 4 lernen", or "Wieder geöffnet: …" for a tick the other way. */
const tick = (done: boolean, title: string | undefined) =>
  about(done ? "Abgehakt" : "Wieder geöffnet", title);

/** "Gelöscht: Vocabulary Unit 4 lernen" */
const removal = (title: string | undefined) => about("Gelöscht", title);

const argsOf = (rejected: Pick<Outbox.Rejected, "args">) =>
  Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    title: undefined,
    doneOn: undefined,
    description: undefined,
    displayName: undefined,
  }));

/** `titles` with the title of a refused new homework, for the changes that hang on it. */
export const withCreated = (
  titles: ReadonlyMap<string, string>,
  created: Pick<Outbox.Rejected, "args"> | undefined,
): ReadonlyMap<string, string> => {
  if (created === undefined) return titles;
  const { id, title } = argsOf(created);

  return id === undefined || title === undefined ? titles : new Map([...titles, [id, title]]);
};

/** "Neue Hausaufgabe: …", "Abgehakt: …", "Eine Änderung". */
export const change = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  titles: ReadonlyMap<string, string>,
): string => {
  const args = argsOf(rejected);

  const title = args.title ?? (args.id === undefined ? undefined : titles.get(args.id));

  switch (rejected.name) {
    case Homework.create.name:
      return about("Neue Hausaufgabe", title);
    case Homework.update.name:
      return about("Geändert", title);
    case Homework.setDone.name:
      return tick(args.doneOn !== undefined, title);
    case Homework.delete.name:
      return removal(title);
    case Homework.addPhoto.name:
      // Its homework is gone with its title, and the photo itself says which one it was.
      return title === undefined ? "Ein Foto zu einer Hausaufgabe" : `Foto hinzugefügt: ${title}`;
    case Homework.removePhoto.name:
      return about("Foto entfernt", title);
    case NotebookProfile.set.name:
    case NotebookProfile.update.name:
      return "Dein Profil im Notizbuch";
    case CourseHistory.keep.name:
      return "Deine Kurswahl im Notizbuch";
    default:
      return "Eine Änderung";
  }
};

const changesHomework: ReadonlySet<string> = new Set([
  Homework.update.name,
  Homework.setDone.name,
  Homework.delete.name,
  Homework.addPhoto.name,
  Homework.removePhoto.name,
]);

/** A refused change with its reason's tag, which says whether the device lost its photo. */
type Reasoned = Pick<Outbox.Rejected, "args"> & {
  readonly reason: Pick<Outbox.Rejected["reason"], "_tag">;
};

const isLost = ({ reason }: Reasoned) => reason._tag === "SyncClient.BlobLost";

/**
 * Whether "Nochmal versuchen" can work for a refused change. A change to a homework needs it still on
 * the device (`titles`): one another device deleted never comes back, and neither does a lost photo.
 */
export const canRetry = (
  rejected: Reasoned & Pick<Outbox.Rejected, "name">,
  titles: ReadonlyMap<string, string>,
): boolean => {
  const { id } = argsOf(rejected);

  return (
    !isLost(rejected) &&
    (!changesHomework.has(rejected.name) || (id !== undefined && titles.has(id)))
  );
};

/**
 * What the change's line leaves out of the text the student typed, a homework's description or the
 * name in the profile, so they can read and copy it before "Verwerfen" drops the only copy.
 */
export const kept = (rejected: Pick<Outbox.Rejected, "name" | "args">): string | undefined => {
  const { description, displayName } = argsOf(rejected);

  switch (rejected.name) {
    case Homework.create.name:
    case Homework.update.name:
      return description;
    case NotebookProfile.set.name:
    case NotebookProfile.update.name:
      return displayName;
    default:
      return undefined;
  }
};

const decodePhoto = Schema.decodeUnknownOption(Schema.Struct({ photo: Attachments.Ref }));

/** The photo of a refused change, which the device keeps until "Verwerfen", unless it lost it. */
export const photo = (rejected: Reasoned): Option.Option<Attachments.Ref> =>
  isLost(rejected)
    ? Option.none()
    : Option.map(decodePhoto(rejected.args), (decoded) => decoded.photo);

/** Where the engine files a refused tick of the homework `id`. */
export const tickOf = (id: string) => SyncClient.filed(Homework.setDone, id);

/** The refused tick a delete that works leaves nothing to retry for. */
export const settles = (rejected: Pick<Outbox.Rejected, "name" | "args">) => {
  const { id } = argsOf(rejected);

  return rejected.name === Homework.delete.name && id !== undefined ? tickOf(id) : undefined;
};

/** What the cards of the notebook's homework, and the PDF, say of its refused changes. */
export const words = ({
  homework,
}: {
  readonly homework: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}): RefusedEntries.Words => {
  const titles = new Map(homework.map((each) => [each.id, each.title]));

  return {
    change: (rejected, created) => change(rejected, withCreated(titles, created)),
    kept,
    photo,
    holds: (id) => titles.has(id),
  };
};
