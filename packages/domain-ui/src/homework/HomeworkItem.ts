/**
 * Homework as the panel and its cards show it: the subject's name and mark, the title, the due date
 * in words and the state. The app builds items from its rows, and a page with demo rows can build
 * the same.
 */
import { CivilDate, type CivilTime, HomeworkDates, type Subject } from "@stu/core";
import * as Option from "effect/Option";

import { SubjectMark } from "../subject/SubjectMark.ts";
import { Due } from "./Due.ts";

export * as HomeworkItem from "./HomeworkItem.ts";

export interface Item {
  readonly id: string;
  /** The subject's name, such as "Mathematik", or the course's where the school named no subject. */
  readonly subject: string;
  /** The subject as a week's cell names it, such as "Mathe". */
  readonly short: string;
  readonly mark: SubjectMark.Mark;
  readonly title: string;
  /** "Bis morgen", "Überfällig seit Montag", "Erledigt am Dienstag" */
  readonly due: string;
  readonly overdue: boolean;
  readonly done: boolean;
  /** Greyed out: done, or open for more than a week past its due date. */
  readonly dimmed: boolean;
  /** Saved on this device and not yet with the server. */
  readonly waiting: boolean;
}

/**
 * How long a ticked homework stays in its place, in milliseconds, for its pen stroke and a second
 * thought, before it moves to where its list sorts it (`useLingeringOrder`).
 */
export const linger = 1200;

/** From 18:00 until 04:00, in milliseconds since midnight, the rest of the day is its evening. */
export const isEvening = (time: number): boolean => time >= 18 * hour || time < 4 * hour;

const hour = 60 * 60_000;

/** What the panel and the list say while the device has no key to the notebook. */
export const locked = {
  title: "Dein Notizbuch ist gesperrt",
  text: "Deine Hausaufgaben sind verschlüsselt. Entsperr dein Notizbuch, dann stehen sie hier.",
} as const;

/** A homework row with its id and what the device knows of its course. */
export interface Source extends HomeworkDates.Listed {
  readonly title: string;
  readonly description?: string | undefined;
  /** The photos on it, of which a row shows only that there are some. */
  readonly photos?: ReadonlyArray<unknown> | undefined;
  readonly course: string;
  readonly subject: Option.Option<Pick<Subject.Row, "name" | "shortName">>;
  readonly waiting: boolean;
  /**
   * When the lesson it is due in starts (`CivilTime.TimeOfDay`), for homework due today whose lesson
   * the device knows.
   */
  readonly dueAt?: number | undefined;
}

export const make = (source: Source, today: CivilTime.PlainDate): Item => ({
  id: source.id,
  ...SubjectMark.named(source.course, source.subject),
  short: Option.match(source.subject, { onNone: () => source.course, onSome: SubjectMark.short }),
  title: source.title,
  due: Due.label(source, today),
  overdue: HomeworkDates.isOverdue(source, today),
  done: source.doneOn !== undefined,
  dimmed: HomeworkDates.isDimmed(source, today),
  waiting: source.waiting,
});

/**
 * What a lesson's sheet shows of its course, in list order: all open homework, however late, and done
 * homework while it is in reach (`HomeworkDates.isInReach`).
 */
export const panel = (
  homework: ReadonlyArray<Source>,
  today: CivilTime.PlainDate,
): ReadonlyArray<Item> =>
  sortedBy(homework.filter(HomeworkDates.inReachOn(today)), HomeworkDates.orderKey).map((each) =>
    make(each, today),
  );

/** Before how many open homework a done one stood. `undefined` while it is open, or gone. */
export const placeAmongOpen = (homework: ReadonlyArray<Source>, id: string): number | undefined => {
  const left = homework.find((each) => each.id === id);

  if (left?.doneOn === undefined) return undefined;

  const key = HomeworkDates.orderKey({ ...left, doneOn: undefined });

  return homework.filter((each) => each.doneOn === undefined && HomeworkDates.orderKey(each) < key)
    .length;
};

/** The parts of homework's page, in their order. */
export type Group = "Überfällig" | "Heute" | "Diese Woche" | "Später" | "Erledigt";

export interface Grouped {
  readonly group: Group;
  readonly homework: ReadonlyArray<Source>;
}

/**
 * Homework by when it is due, without empty groups: every open one by due date, then every done one
 * by the day it was ticked, the latest first, so what was just finished is on top however late it
 * was. "Diese Woche" ends on Sunday. Ties go by due date, then id, so every device shows the same.
 */
export const groups = (
  homework: ReadonlyArray<Source>,
  today: CivilTime.PlainDate,
): ReadonlyArray<Grouped> => {
  const sunday = CivilDate.addDays(today, 7 - CivilDate.dayOfWeek(today));

  const groupOf = ({ dueOn }: Source): Group =>
    CivilDate.order(dueOn, today) < 0
      ? "Überfällig"
      : CivilDate.order(dueOn, today) === 0
        ? "Heute"
        : CivilDate.order(dueOn, sunday) <= 0
          ? "Diese Woche"
          : "Später";

  const open = sortedBy(
    homework.filter((each) => each.doneOn === undefined),
    HomeworkDates.orderKey,
  );

  const done = sortedBy(
    homework.flatMap((each) => (each.doneOn === undefined ? [] : [{ each, doneOn: each.doneOn }])),
    ({ each, doneOn }) => `${CivilDate.format(doneOn)}${CivilDate.format(each.dueOn)}${each.id}`,
  )
    .map(({ each }) => each)
    .reverse();

  const parts = Map.groupBy(open, groupOf).set("Erledigt", done);

  return order.flatMap((group) => {
    const part = parts.get(group) ?? [];

    return part.length === 0 ? [] : [{ group, homework: part }];
  });
};

const order: ReadonlyArray<Group> = ["Überfällig", "Heute", "Diese Woche", "Später", "Erledigt"];

// Sorts by a key worked out once per homework, not twice in every comparison (`orderKey`).
const sortedBy = <A>(items: ReadonlyArray<A>, key: (item: A) => string): Array<A> =>
  items
    .map((item) => ({ key: key(item), item }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
    .map(({ item }) => item);

/** One homework's page: the card's facts, the text, and its due date written out. */
export interface Detail extends Item {
  readonly description: string | undefined;
  /** "Freitag, 20. November", "Heute, Mittwoch", or "Überfällig seit Montag". */
  readonly dueDate: string;
  /** Past its due date, whether or not it is done by now. */
  readonly late: boolean;
}

export const detail = (source: Source, today: CivilTime.PlainDate): Detail => {
  const open = { ...source, doneOn: undefined };
  const late = HomeworkDates.isOverdue(open, today);

  return {
    ...make(source, today),
    description: source.description,
    dueDate: late ? Due.label(open, today) : Due.day(source.dueOn, today),
    late,
  };
};
