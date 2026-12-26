import { assert, describe, it } from "@effect/vitest";
import { CivilTime, Course, Homework, Notebook } from "@stu/core";
import { Refusal } from "@stu/sync";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { Refused } from "./Refused.ts";

const notebook = Notebook.Id.make("notebook-lena");
const id = Homework.Id.make("1b4e28ba-2fa1-41d2-883f-0016d3cca427");
const titles = new Map([[id, "Vocabulary Unit 4 lernen"]]);
const today = Schema.decodeSync(CivilTime.PlainDate)("2026-11-16");

// The args as the outbox stores them: encoded by the mutator's own JSON codec.
const encodeSetDone = Schema.encodeSync(Homework.setDone.args);
const encodeUpdate = Schema.encodeSync(Homework.update.args);
const encodeDelete = Schema.encodeSync(Homework.delete.args);
const encodeCreate = Schema.encodeSync(Homework.create.args);
const encodeAddPhoto = Schema.encodeSync(Homework.addPhoto.args);

describe("Refused.change", () => {
  it.each([
    [
      "a tick",
      Homework.setDone.name,
      encodeSetDone({ notebook, id, doneOn: today }),
      "Abgehakt: Vocabulary Unit 4 lernen",
    ],
    [
      "a reopen, whose absent doneOn is stored as null",
      Homework.setDone.name,
      encodeSetDone({ notebook, id, doneOn: undefined }),
      "Wieder geöffnet: Vocabulary Unit 4 lernen",
    ],
    [
      "an update without a title",
      Homework.update.name,
      encodeUpdate({ notebook, id, title: undefined }),
      "Geändert: Vocabulary Unit 4 lernen",
    ],
  ])("names the homework for %s", (_, name, args, line) => {
    assert.strictEqual(Refused.change({ name, args }, titles), line);
  });
});

describe("a refused photo", () => {
  const gone = Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff");

  const photo = {
    blob: "a".repeat(64),
    key: "k".repeat(43),
    type: "image/jpeg",
    width: 1536,
    height: 2048,
  };

  const added = (homework: Homework.Id) => ({
    name: Homework.addPhoto.name,
    args: encodeAddPhoto({ notebook, id: homework, photo }),
    reason: Refusal.BlobQuotaFull.make(),
  });

  it("is on its card, and can go again only while its homework is here", () => {
    assert.deepStrictEqual(Refused.photo(added(gone)), Option.some(photo));
    assert.deepStrictEqual(
      [added(id), added(gone)].map((each) => [
        Refused.change(each, titles),
        Refused.canRetry(each, titles),
      ]),
      [
        ["Foto hinzugefügt: Vocabulary Unit 4 lernen", true],
        ["Ein Foto zu einer Hausaufgabe", false],
      ],
    );
  });

  it("is on no card of one the device lost, which can't go again, and on no other change", () => {
    const lost = { ...added(id), reason: Refusal.BlobLost.make() };

    assert.isTrue(Option.isNone(Refused.photo(lost)));
    assert.isFalse(Refused.canRetry(lost, titles));

    const tick = { ...lost, args: encodeSetDone({ notebook, id, doneOn: today }) };

    assert.isTrue(Option.isNone(Refused.photo(tick)));
  });
});

describe("Refused.canRetry", () => {
  const gone = Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff");

  it.each([
    [
      "a tick of homework still here",
      Homework.setDone.name,
      encodeSetDone({ notebook, id, doneOn: today }),
      true,
    ],
    [
      "a tick of homework deleted since",
      Homework.setDone.name,
      encodeSetDone({ notebook, id: gone, doneOn: today }),
      false,
    ],
    [
      "an update of homework deleted since",
      Homework.update.name,
      encodeUpdate({ notebook, id: gone }),
      false,
    ],
    [
      "a delete of homework deleted since",
      Homework.delete.name,
      encodeDelete({ notebook, id: gone }),
      false,
    ],
    [
      "a new homework",
      Homework.create.name,
      encodeCreate({
        notebook,
        id: gone,
        courseId: Course.Id.make("c-1"),
        title: Homework.Title.make("Referat"),
        dueOn: today,
      }),
      true,
    ],
  ])("offers a retry for %s: %s", (_, name, args, retryable) => {
    const reason = Refusal.BlobQuotaFull.make();

    assert.strictEqual(Refused.canRetry({ name, args, reason }, titles), retryable);
  });
});

it("a tick that hangs on a refused new homework names it", () => {
  const created = { args: { notebook, id: "c7e1d2f3", title: "Referat" } };
  const tick = { name: Homework.setDone.name, args: { notebook, id: "c7e1d2f3", doneOn: null } };

  assert.strictEqual(
    Refused.change(tick, Refused.withCreated(titles, created)),
    "Wieder geöffnet: Referat",
  );
});

describe("Refused.kept", () => {
  const gone = Homework.Id.make("6f9619ff-8b86-4011-b42d-00c04fc964ff");
  const description = Homework.Description.make("Seite 12, Aufgabe 3");

  it.each([
    [
      "a new homework",
      Homework.create.name,
      encodeCreate({
        notebook,
        id,
        courseId: Course.Id.make("c-1"),
        title: Homework.Title.make("Referat"),
        description,
        dueOn: today,
      }),
      description,
    ],
    [
      "an edit of homework deleted since",
      Homework.update.name,
      encodeUpdate({ notebook, id: gone, description }),
      description,
    ],
    [
      "an edit that removed the description",
      Homework.update.name,
      encodeUpdate({ notebook, id, description: null }),
      undefined,
    ],
  ])("shows the typed description of %s", (_, name, args, kept) => {
    assert.strictEqual(Refused.kept({ name, args }), kept);
  });
});
