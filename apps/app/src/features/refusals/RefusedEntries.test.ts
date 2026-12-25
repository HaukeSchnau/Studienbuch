import { expect, it } from "@effect/vitest";
import { Absence, Homework } from "@stu/core";
import type { Outbox } from "@stu/sync/client";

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
