import { assert, describe, it } from "@effect/vitest";
import * as Option from "effect/Option";

import { Kept } from "./Kept.ts";

const places = ["device", "public computer", "private window"] as const;
const stay = /bleiben (deine neuen Einträge )?(hier|auf diesem Gerät)/u;
const whileOpen = /nur, solange dieses Fenster offen ist und du es nicht neu lädst/u;

describe("Kept.place", () => {
  it.each([
    { publicComputer: true, storage: "memory only", place: "public computer" },
    { publicComputer: false, storage: "memory only", place: "private window" },
    { publicComputer: false, storage: "may be deleted", place: "device" },
    { publicComputer: false, storage: "kept", place: "device" },
  ] as const)(
    "public computer $publicComputer, storage $storage: $place",
    ({ publicComputer, storage, place }) => {
      assert.strictEqual(Kept.place(publicComputer, Option.some(storage)), place);
    },
  );
});

// Where the page's memory alone holds the entries, a reload or a closed window deletes them.
describe.each(places)("entries kept on a %s", (place) => {
  it.each([
    { state: "the session ended", text: Kept.signedOut(place) },
    { state: "the key was renewed elsewhere", text: Kept.keyBehind(place) },
    { state: "the key isn't the account's", text: Kept.notTheAccounts(place) },
  ])("$state: the notice says how long they stay", ({ text }) => {
    assert.match(text, place === "device" ? stay : whileOpen);
    assert.notMatch(text, place === "device" ? whileOpen : stay);
  });

  // An update reloads the page, so only a device that keeps its entries may be told to update.
  it("nothing after a restore or a blocked change leads to a reload", () => {
    for (const text of [
      Kept.unreviewed(place),
      Kept.onTheOtherDevice(Option.none(), place),
      Kept.stuck(place),
    ]) {
      assert.strictEqual(/es nicht neu/u.test(text), place !== "device");
    }

    assert.strictEqual(Kept.stuck(place).includes("Update"), place === "device");
    assert.strictEqual(Kept.stuck(place).includes("PDF"), place !== "public computer");
  });

  // A public computer gets no file (`EntriesRow`).
  it("the PDF is offered only in a private window", () => {
    for (const text of [Kept.notTheAccounts(place), Kept.outdated(2, place)]) {
      assert.strictEqual(text.includes("PDF"), place === "private window");
    }
  });
});

describe("Kept.outdated", () => {
  it.each([
    { waiting: 1, kept: "device", says: /1 Änderung wartet auf diesem Gerät und kommt an/u },
    {
      waiting: 3,
      kept: "public computer",
      says: /gehen beim Neuladen verloren\. Schreib sie dir/u,
    },
    { waiting: 1, kept: "private window", says: /geht beim Neuladen verloren\. Sichere sie/u },
    { waiting: 0, kept: "public computer", says: /abgleichen\. Lade die Seite neu\.$/u },
  ] as const)("an outdated app with $waiting waiting on a $kept", ({ waiting, kept, says }) => {
    assert.match(Kept.outdated(waiting, kept), says);
  });
});
