import { describe, expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Calendar from "temporal-polyfill/fns/Calendar";
import * as PlainDateFns from "temporal-polyfill/fns/PlainDate";

import type { HomeworkItem } from "./HomeworkItem.ts";
import { Lines } from "./Lines.ts";

const date = (iso: string) => PlainDateFns.fromString(iso, Calendar.getISO);

// Wednesday, 28 October 2026.
const today = date("2026-10-28");

const homework = (id: string, dueOn: string, doneOn?: string): HomeworkItem.Source => ({
  id,
  dueOn: date(dueOn),
  doneOn: doneOn === undefined ? undefined : date(doneOn),
  title: id,
  course: "MA-1",
  subject: Option.none(),
  waiting: false,
});

const bio = homework("bio", "2026-10-28");
const math = homework("math", "2026-10-30");
const german = homework("german", "2026-10-31");
const done = (source: HomeworkItem.Source) => ({ ...source, doneOn: today });

const list = (scope: Lines.Scope, ...sources: ReadonlyArray<HomeworkItem.Source>) =>
  Lines.read(Lines.initial(scope, { visible: true, reader: false }), sources, today);

const read = (state: Lines.State, ...sources: ReadonlyArray<HomeworkItem.Source>) =>
  Lines.read(state, sources, today);

const look = (state: Lines.State, seen: Lines.Seen) =>
  Lines.read(state, state.homework, today, seen);

/** Each line's key, with `+` while it arrives and `-` while it leaves. */
const shown = ({ shown: lines }: Lines.State) =>
  lines.map(({ key, motion }) => `${{ none: "", arrives: "+", leaves: "-" }[motion]}${key}`);

describe("Lines", () => {
  it("keeps a ticked homework in its place until its line has left", () => {
    const ticked = read(list("open", bio, math, german), bio, done(math), german);

    expect(shown(ticked)).toEqual(["open bio", "-open math", "open german"]);
    expect(shown(Lines.settled(ticked, "open math"))).toEqual(["open bio", "open german"]);
  });

  it("puts a homework back when the tick is undone, during its leave and after", () => {
    const ticked = read(list("open", bio, math), bio, done(math));

    expect(shown(read(ticked, bio, math))).toEqual(["open bio", "open math"]);
    expect(shown(read(Lines.settled(ticked, "open math"), bio, math))).toEqual([
      "open bio",
      "+open math",
    ]);
  });

  it("shows a done homework under Erledigt only once it left its group, and its heading with it", () => {
    const ticked = read(list("all", bio, math), done(bio), math);

    expect(shown(ticked)).toEqual(["-Heute", "-open bio", "Diese Woche", "open math"]);
    expect(shown(Lines.settled(Lines.settled(ticked, "Heute"), "open bio"))).toEqual([
      "Diese Woche",
      "open math",
      "+Erledigt",
      "+done bio",
    ]);
  });

  it("lets two homework ticked one after the other leave each in its own time", () => {
    const first = read(list("open", bio, math, german), done(bio), math, german);
    const second = read(first, done(bio), done(math), german);

    expect(shown(second)).toEqual(["-open bio", "-open math", "open german"]);
    expect(shown(Lines.settled(second, "open bio"))).toEqual(["-open math", "open german"]);
  });

  it("forgets every homework once the notebook locks, and starts anew after", () => {
    const locked = Lines.read(read(list("open", bio, math), done(bio), math), undefined, today);

    expect(shown(locked)).toEqual([]);
    expect(JSON.stringify(locked)).not.toContain("bio");
    expect(shown(read(locked, math))).toEqual(["open math"]);
  });

  it("keeps a ticked row in place for a screen reader until the last open one is done", () => {
    const here = { visible: true, reader: true };
    const away = { visible: false, reader: true };
    const ticked = read(look(list("all", bio, math), here), done(bio), math);

    expect(shown(ticked)).toEqual(["Heute", "open bio", "Diese Woche", "open math"]);
    expect(shown(read(ticked, done(bio), done(math)))).toEqual([
      "-Heute",
      "-open bio",
      "-Diese Woche",
      "-open math",
    ]);

    // At once when the student leaves, or comes back from ticking it on another screen.
    const elsewhere = read(look(list("all", bio, math), away), done(bio), math);

    for (const state of [look(ticked, away), look(elsewhere, here)]) {
      expect(shown(state)).toEqual(["Diese Woche", "open math", "+Erledigt", "+done bio"]);
    }
  });

  it("celebrates only in front of the student", () => {
    const behind = look(read(list("open", bio), done(bio)), { visible: false, reader: false });

    expect(shown(Lines.settled(behind, "open bio"))).toEqual(["AllDone"]);
  });

  it("lets a new homework arrive once its sheet goes, but at once for a screen reader or a lock", () => {
    const here = { visible: true, reader: false };
    const away = { visible: false, reader: false };
    const added = [bio, math];
    const behind = Lines.follow(list("open", bio), added, today, away);

    expect(shown(behind)).toEqual(["open bio"]);
    expect(Lines.follow(behind, added, today, away)).toBe(behind);
    expect(shown(Lines.follow(behind, added, today, here))).toEqual(["open bio", "+open math"]);

    expect(shown(Lines.follow(behind, added, today, { ...away, reader: true }))).toEqual([
      "open bio",
      "+open math",
    ]);
    expect(shown(Lines.follow(behind, undefined, today, away))).toEqual([]);
    // A list that opens behind another screen has nothing to wait with.
    expect(shown(Lines.follow(Lines.initial("open", away), added, today, away))).toEqual([
      "open bio",
      "open math",
    ]);
  });

  it("drops a deleted homework at once", () => {
    expect(shown(read(list("open", bio, math), math))).toEqual(["open math"]);
  });

  it("says that all is done only after the last one was, and whether it was ticked here", () => {
    const here = Lines.settled(read(Lines.tapped(list("open", bio), "bio"), done(bio)), "open bio");

    const elsewhere = Lines.settled(read(list("open", bio), done(bio)), "open bio");

    expect(here.shown.map(({ line }) => line)).toEqual([Lines.Line.AllDone({ mine: true })]);
    expect(elsewhere.shown.map(({ line }) => line)).toEqual([Lines.Line.AllDone({ mine: false })]);
    expect(shown(read(here, done(bio)))).toEqual(["+AllDone"]);
  });

  it.each([
    ["nothing was ever entered", list("open"), false],
    ["all was done before", list("open", done(bio)), true],
    ["the last one was deleted", read(list("open", bio)), true],
    [
      "all were deleted before",
      Lines.read(
        Lines.initial("open", { visible: true, reader: false }),
        [],
        today,
        undefined,
        true,
      ),
      true,
    ],
  ])("says that nothing is open when %s", (_, state, ever) => {
    expect(state.shown.map(({ line }) => line)).toEqual([Lines.Line.NothingOpen({ ever })]);
  });
});
