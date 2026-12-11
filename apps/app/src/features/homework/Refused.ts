import { CourseHistory, Homework, NotebookProfile } from "@stu/core";
import type { Outbox } from "@stu/sync/client";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { HomeworkState } from "./HomeworkState.ts";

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
    }),
  ),
);

const about = (verb: string, title: string | undefined) =>
  `${verb}: ${title ?? "eine Hausaufgabe"}`;

/** "Abgehakt: Vocabulary Unit 4 lernen", or "Wieder geöffnet: …" for a tick the other way. */
export const tick = (done: boolean, title: string | undefined) =>
  about(done ? "Abgehakt" : "Wieder geöffnet", title);

/** "Gelöscht: Vocabulary Unit 4 lernen" */
export const removal = (title: string | undefined) => about("Gelöscht", title);

const argsOf = (rejected: Pick<Outbox.Rejected, "args">) =>
  Option.getOrElse(decodeArgs(rejected.args), () => ({
    id: undefined,
    title: undefined,
    doneOn: undefined,
    description: undefined,
  }));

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
]);

/**
 * Whether "Nochmal versuchen" can work for a change the server refused. A change to a homework
 * needs it still on the device (`titles`): one another device deleted never comes back.
 */
export const canRetry = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  titles: ReadonlyMap<string, string>,
): boolean => {
  const { id } = argsOf(rejected);

  return !changesHomework.has(rejected.name) || (id !== undefined && titles.has(id));
};

/**
 * The description an edit carried when its homework is gone, so the student can still read and
 * copy it: the card can't bring the edit back, and "Verwerfen" drops the only copy.
 */
export const kept = (
  rejected: Pick<Outbox.Rejected, "name" | "args">,
  titles: ReadonlyMap<string, string>,
): string | undefined =>
  rejected.name === Homework.update.name && !canRetry(rejected, titles)
    ? argsOf(rejected).description
    : undefined;

/**
 * The lines for the ticks and deletes this device refused itself, each with its refusal and whether
 * a retry can work. None without the notebook's key, where the screens show nothing of the
 * notebook. One about homework another device deleted since keeps its card, about "eine
 * Hausaufgabe", with nothing to retry.
 */
export const local = (
  held: ReadonlyArray<HomeworkState.LocalRefusal>,
  titles: ReadonlyMap<string, string>,
  readable: boolean,
) =>
  readable
    ? held.map((refused) => ({
        refused,
        retryable: titles.has(refused.id),
        change:
          refused._tag === "HomeworkState.NotToggled"
            ? tick(refused.done, titles.get(refused.id))
            : removal(titles.get(refused.id)),
      }))
    : [];
