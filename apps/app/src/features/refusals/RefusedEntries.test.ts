import { expect, it } from "@effect/vitest";
import { Absence, Grade, Homework } from "@stu/core";
import { type Outbox, SyncClient } from "@stu/sync/client";

import { RefusedEntries } from "./RefusedEntries.ts";

const refused = (mutationId: number, name: string, id: string, tag: string): Outbox.Rejected => ({
  clientId: "phone",
  mutationId,
  name,
  version: 1,
  args: { notebook: "nb-lena", id },
  at: mutationId,
  reason: { _tag: tag },
});

const absence = refused(1, Absence.record.name, "a", "Absence.AlreadyRecorded");
const parent = refused(2, Absence.sign.name, "a", "Absence.NotFound");
const teacher = refused(3, Absence.sign.name, "a", "Absence.NotFound");
const elsewhere = refused(4, Absence.sign.name, "b", "Absence.NotFound");

// The phone noted an absence offline that another device had noted already, and both signed on it.
it("a change to an entry whose creation was refused too hangs on that one's card", () => {
  expect(RefusedEntries.groups([parent, absence, elsewhere, teacher])).toEqual([
    { rejected: absence, hanging: [parent, teacher] },
    { rejected: elsewhere, hanging: [] },
  ]);
});

it("a change that names no entry hangs on none", () => {
  const broken = { ...absence, args: {} };
  const profile = { ...parent, name: "notebookProfile.update", args: { notebook: "nb-lena" } };

  expect(RefusedEntries.groups([broken, profile])).toEqual([
    { rejected: broken, hanging: [] },
    { rejected: profile, hanging: [] },
  ]);
});

it("an entry that was missing at the time and is on the device now isn't called deleted", () => {
  const holds = (id: string) => id === "b";
  const tick = refused(5, Homework.setDone.name, "b", "Sync.NotAllowed");

  expect([elsewhere, parent, tick].map((each) => RefusedEntries.isBack(each, holds))).toEqual([
    true,
    false,
    false,
  ]);
});

// Legal's condition for keeping it: nothing passes it on to a teacher, a parent or the school.
it("the PDF leaves out what reminds the student alone of a missed Klausur", () => {
  const settled = refused(1, Absence.settleExam.name, "a", "Absence.NotFound");
  const signed = refused(2, Absence.sign.name, "a", "Absence.NotFound");
  const entered = refused(3, Absence.enter.name, "new", "Sync.NotMember");
  const ofNew = refused(4, Absence.settleExam.name, "new", "Absence.NotFound");

  const words = {
    change: ({ mutationId }: Outbox.Rejected) => String(mutationId),
    kept: () => undefined,
    holds: () => false,
  };

  expect(
    RefusedEntries.cards([settled, signed, entered, ofNew], words).map(({ about, hanging }) => [
      about,
      hanging.length,
    ]),
  ).toEqual([
    ["2", 0],
    ["3", 0],
  ]);
});

// Every area's refused restores show with the homework, while the newer card is in its own area.
it("a refused restore offers nothing while a newer version of its entry waits for a decision", () => {
  const entry = { space: "nb-lena", table: Grade.Row.name, id: "g", row: {} };

  const restore = (part: ReadonlyArray<string>) => ({
    ...refused(5, `sync.restore.${Grade.Row.name}`, "g", "Sync.TooLarge"),
    args: { space: "nb-lena", id: "g", part, row: {} },
  });

  const offers = (part: ReadonlyArray<string>, newer: { id?: string; part: Array<string> }) =>
    RefusedEntries.offers(restore(part), {
      canRetry: () => true,
      waits: (rejected) => SyncClient.waitsForNewer(rejected, [{ ...entry, ...newer, at: 1 }]),
    });

  const both = { retry: true, dismiss: true };

  expect(offers([], { part: [] })).toEqual({ retry: false, dismiss: false });
  expect(offers([], { part: ["note"] })).toEqual(both);
  expect(offers(["note"], { part: [] })).toEqual(both);
  expect(offers([], { id: "another", part: [] })).toEqual(both);
});
