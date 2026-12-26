import { assert, describe, expect, it } from "@effect/vitest";
import { School, Timetable } from "@stu/core";
import * as Cron from "effect/Cron";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import { Export } from "../corpus/Export.ts";
import { ImportJob } from "../ImportJob.ts";
import { ImportRun } from "../ImportRun.ts";
import { Lease } from "../Lease.ts";
import { IgsLilienthal } from "./IgsLilienthal.ts";
import { SchoolProfile } from "./SchoolProfile.ts";

const { Lasting, CohortWide, Collection } = SchoolProfile.Classification;

describe("IgsLilienthal", () => {
  it.each([
    { name: "11.2", is: Lasting({ gradeLevel: 11 }) },
    { name: "8.1", is: Lasting({ gradeLevel: 8 }) },
    { name: "12", is: CohortWide({ gradeLevel: 12 }) },
    { name: "13", is: CohortWide({ gradeLevel: 13 }) },
    { name: "12.1", is: CohortWide({ gradeLevel: 12 }) },
    // A grade below the upper school gathers its classes.
    { name: "8", is: Collection() },
    { name: "11", is: Collection() },
    { name: "14", is: Collection() },
    { name: "14.1", is: Collection() },
    { name: "0.1", is: Collection() },
    { name: "11.2 ", is: Collection() },
    { name: " 12", is: Collection() },
    { name: "١١.٢", is: Collection() },
    { name: "１２", is: Collection() },
    { name: "11/2", is: Collection() },
    { name: "Q1", is: Collection() },
    { name: "", is: Collection() },
  ])("classifies '$name'", ({ name, is }) => {
    assert.deepStrictEqual(IgsLilienthal.classify(name), is);
  });

  it.each([
    { classification: Lasting({ gradeLevel: 11 }), read: Option.some(11) },
    { classification: CohortWide({ gradeLevel: 13 }), read: Option.some(13) },
    { classification: Lasting({ gradeLevel: 10 }), read: Option.none() },
    { classification: Collection(), read: Option.none() },
  ])("reads $classification._tag classes of the upper school only", ({ classification, read }) => {
    assert.deepStrictEqual(
      SchoolProfile.gradeLevelRead(IgsLilienthal.profile, classification),
      read,
    );
  });

  // The self-check's years are a list of their own, so reading a year's lessons reads no pupil's view.
  it.each([
    { classes: ["11.2"], reads: true },
    { classes: ["13"], reads: true },
    { classes: ["9.1"], reads: false },
    { classes: ["5.3"], reads: false },
    { classes: ["10.1", "11.2"], reads: true },
    { classes: [], reads: false },
  ])("reads the own view of a student of $classes: $reads", ({ classes, reads }) => {
    const profile = { ...IgsLilienthal.profile, gradeLevels: [5, 9, 10, 11, 12, 13] as const };
    const student = { classes: classes.map((shortName) => ({ class: { shortName } })) };

    assert.strictEqual(SchoolProfile.readsStudent(profile, student), reads);
  });

  // In corpus v1 every event under one teacher was one of that teacher's courses on an outing,
  // and all but one of the others were seen by nearly every student of their classes.
  it.each([
    { name: "a lesson", subject: Option.some("MA"), teachers: ["LB"], kind: "Own" },
    { name: "a lesson without a teacher", subject: Option.some("MA"), teachers: [], kind: "Own" },
    { name: "a day for the whole school", subject: Option.none(), teachers: [], kind: "Joined" },
    { name: "a project week", subject: Option.none(), teachers: ["LB", "LC"], kind: "Joined" },
    { name: "one teacher's outing", subject: Option.none(), teachers: ["LB"], kind: "Outing" },
  ])("files $name as $kind", ({ subject, teachers, kind }) => {
    assert.strictEqual(IgsLilienthal.profile.entryKind({ subject, teachers }), kind);
  });

  // The corpus of 2026-11-18 plans the odd weeks' lessons for 2027-W02, the first week after
  // Christmas, so the turn goes on through 2026-W53 instead of following the week number.
  it.each([
    { week: "2026-W41", label: "A" },
    { week: "2026-W44", label: "B" },
    { week: "2026-W45", label: "A" },
    { week: "2026-W52", label: "B" },
    { week: "2026-W53", label: "A" },
    { week: "2027-W01", label: "B" },
    { week: "2027-W02", label: "A" },
    { week: "2027-W03", label: "B" },
    { week: "2027-W14", label: "A" },
  ])("labels $week $label", ({ week, label }) => {
    assert.deepStrictEqual(IgsLilienthal.profile.weekLabel(week), Option.some(label));
  });

  // The Qualifikationsphase's course subjects, as Jahrgang 12 and 13 name them in corpus v1.
  it.each([
    { shortName: "MA1", kind: Option.some("Mathematics") },
    { shortName: "ma2", kind: Option.some("Mathematics") },
    { shortName: "CH23", kind: Option.some("Chemistry") },
    { shortName: "de4", kind: Option.some("German") },
    { shortName: "sn1", kind: Option.some("Spanish") },
    { shortName: "ds1", kind: Option.some("Drama") },
    { shortName: "PW23", kind: Option.some("Politics") },
    { shortName: "GE1", kind: Option.some("History") },
    { shortName: "EK1", kind: Option.some("Geography") },
    { shortName: "wn23", kind: Option.some("Ethics") },
    { shortName: "re2", kind: Option.some("Religion") },
    { shortName: "if23", kind: Option.some("ComputerScience") },
    { shortName: "sf4", kind: Option.some("Seminar") },
    { shortName: "sp3", kind: Option.some("Sport") },
    { shortName: "st1", kind: Option.some("Sport") },
    // The Einführungsphase's names, and anything else, stay without a kind.
    { shortName: "MA", kind: Option.none() },
    { shortName: "Biologie", kind: Option.none() },
    { shortName: "Tutorium", kind: Option.none() },
    { shortName: "ma123", kind: Option.none() },
    { shortName: "m1", kind: Option.none() },
    { shortName: "ma 1", kind: Option.none() },
    { shortName: "ｍａ1", kind: Option.none() },
    { shortName: "ma١", kind: Option.none() },
    { shortName: "", kind: Option.none() },
  ])("gives '$shortName' the kind $kind", ({ shortName, kind }) => {
    assert.deepStrictEqual(IgsLilienthal.profile.subjectKind(shortName), kind);
  });

  // The phrase comes out in the profile's spelling, so the row never holds what WebUntis sent.
  it.each([
    { text: "Vertretung", phrase: Option.some("Vertretung") },
    { text: "  VERTRETUNG ", phrase: Option.some("Vertretung") },
    { text: "Raumänderung".normalize("NFD"), phrase: Option.some("Raumänderung") },
    { text: "Ｖｅｒｔｒｅｔｕｎｇ", phrase: Option.some("Vertretung") },
    { text: "eva", phrase: Option.some("EVA") },
    { text: "Vertretung für Wiebke", phrase: Option.none() },
    { text: "Vertretung: Raum 101", phrase: Option.none() },
    { text: "Vertretungs", phrase: Option.none() },
    { text: "", phrase: Option.none() },
  ])("reads '$text' as a stock phrase: $phrase", ({ text, phrase }) => {
    assert.deepStrictEqual(SchoolProfile.stockPhrase(IgsLilienthal.profile, text), phrase);
  });

  // A normal day, and the two on which the clocks change.
  it.each(["2026-11-02", "2026-03-29", "2026-10-25"])(
    "reserves within the cap on %s, and every run ends before midnight",
    (date) => {
      const { school } = IgsLilienthal.profile;
      const noon = DateTime.makeUnsafe(`${date}T12:00:00Z`);
      const start = ImportRun.endOfDay(school, DateTime.subtract(noon, { days: 1 }));
      const end = ImportRun.endOfDay(school, noon);

      const runs = Object.values(IgsLilienthal.schedule).map((run) => {
        const starts: Array<DateTime.Utc> = [];

        for (const next of Cron.sequence(run.cron, DateTime.subtract(start, { seconds: 1 }))) {
          const at = DateTime.makeUnsafe(next);

          if (!DateTime.isLessThan(at, end)) break;

          starts.push(at);
        }

        return { count: starts.length, maximum: run.maximum, last: starts.at(-1) };
      });

      const reserved = runs.reduce((sum, { count, maximum }) => sum + count * maximum, 0);

      const lastEnd = runs.flatMap(({ last }) =>
        last === undefined ? [] : [DateTime.addDuration(last, Lease.deadline)],
      );

      expect({
        runs: runs.map(({ count }) => count),
        reserved,
        fits: reserved <= ImportRun.dailyCap,
        beforeMidnight: lastEnd.every((at) =>
          DateTime.isLessThan(at, DateTime.subtractDuration(end, Duration.minutes(1))),
        ),
      }).toEqual({ runs: [96, 1], reserved: 2796, fits: true, beforeMidnight: true });
    },
  );

  // Eight weeks across the spring and the autumn change of the clocks.
  it.each(["2026-03-16", "2026-10-12"])(
    "exports once a week from %s on, Mondays at 00:30, while no run reads or writes the store",
    (date) => {
      const { timeZone } = IgsLilienthal.profile.school;
      const from = DateTime.makeUnsafe(`${date}T00:00:00Z`);

      const startsOf = (cron: Cron.Cron, until: DateTime.Utc) => {
        const starts: Array<DateTime.Utc> = [];

        for (const next of Cron.sequence(cron, DateTime.subtract(from, { days: 1 }))) {
          const at = DateTime.makeUnsafe(next);

          if (!DateTime.isLessThan(at, until)) break;

          starts.push(at);
        }

        return starts;
      };

      const slots = startsOf(IgsLilienthal.weeklyExport, DateTime.add(from, { weeks: 8 })).filter(
        (slot) => !DateTime.isLessThan(slot, from),
      );

      const runs = Object.values(IgsLilienthal.schedule).flatMap((run) =>
        startsOf(run.cron, DateTime.add(from, { weeks: 9 })),
      );

      // A run reads and stores until its deadline; an export gets an hour.
      const clashes = slots.filter((slot) =>
        runs.some(
          (start) =>
            DateTime.isLessThan(slot, DateTime.addDuration(start, ImportJob.deadline)) &&
            DateTime.isLessThan(start, DateTime.add(slot, { hours: 1 })),
        ),
      );

      const local = slots.map((slot) => {
        const parts = DateTime.toParts(DateTime.makeZonedUnsafe(slot, { timeZone }));

        return `${parts.weekDay} ${parts.hour}:${parts.minute}`;
      });

      // On time, the store still holds everything each week can need.
      const held = slots.every((slot) =>
        Export.holds(timeZone, DateTime.subtract(slot, { days: Export.days }), slot),
      );

      expect({ local, clashes, held }).toEqual({
        local: Array(8).fill("1 0:30"),
        clashes: [],
        held: true,
      });
    },
  );

  // A run publishes the Stand of its start once `statusStep` has passed since the last one, and the
  // devices hold it within a minute. A run that starts a few seconds early misses the step by a
  // hair, so only the run after it publishes: a Stand every 40 minutes, from the nightly run or the
  // 06:00 one. On beta (27.11. to 10.12.) every run ended within 27 seconds.
  it.each(
    ["2026-11-02", "2026-03-29", "2026-10-25"].flatMap((date) => [
      { date, from: "05:30" },
      { date, from: "06:00" },
    ]),
  )(
    "shows no Stand on $date while every run publishes, every 40 minutes from $from",
    ({ date, from }) => {
      const { school } = IgsLilienthal.profile;
      const noon = DateTime.makeUnsafe(`${date}T12:00:00Z`);
      const start = ImportRun.endOfDay(school, DateTime.subtract(noon, { days: 1 }));
      const end = ImportRun.endOfDay(school, noon);
      const since = DateTime.subtract(start, { days: 1 });

      const starts = Object.values(IgsLilienthal.schedule)
        .flatMap(({ cron }) => {
          const each: Array<number> = [];

          for (const next of Cron.sequence(cron, since)) {
            if (next.getTime() >= DateTime.toEpochMillis(end)) break;

            each.push(next.getTime());
          }

          return each;
        })
        .toSorted((a, b) => a - b);

      const sixOClock = starts.find(
        (at) =>
          at >= DateTime.toEpochMillis(start) && School.now(school, at).time === 6 * 3_600_000,
      );

      const published: Array<number> = [];

      for (const at of starts) {
        const last = published.at(-1);

        if (
          last === undefined ||
          at - last > Duration.toMillis(ImportRun.statusStep) ||
          (from === "06:00" && at === sixOClock)
        ) {
          published.push(at);
        }
      }

      const shown: Array<string> = [];

      for (let at = DateTime.toEpochMillis(start); at < DateTime.toEpochMillis(end); at += 60_000) {
        const observedAt = published.findLast((stand) => stand + 60_000 <= at);
        const now = School.now(school, at);

        if (observedAt !== undefined && Option.isSome(Timetable.age(observedAt, now))) {
          shown.push(DateTime.formatIso(DateTime.makeUnsafe(at)));
        }
      }

      expect(shown).toEqual([]);
    },
  );
});
