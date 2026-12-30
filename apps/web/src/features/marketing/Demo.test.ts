import { describe, expect, it } from "@effect/vitest";

import * as Option from "effect/Option";

import { Demo } from "./Demo.ts";

const run = (state: Demo.State, actions: ReadonlyArray<Demo.Action>) =>
  actions.reduce(Demo.reduce, state);

const waiting = (state: Demo.State) =>
  state.homework.filter((item) => item.waiting).map((item) => item.id);

describe("Demo", () => {
  it("sends each tick when its own wait is over", () => {
    const ticked = run(Demo.initial, [
      { kind: "tick", homework: "hw-en" },
      { kind: "tick", homework: "hw-de" },
      { kind: "tick", homework: "hw-de" },
    ]);

    const first = run(ticked, [{ kind: "synced", homework: "hw-en" }]);

    expect(waiting(first)).toEqual(["hw-de"]);
    expect(first.signal).toBe("waiting");

    const second = run(first, [{ kind: "synced", homework: "hw-de" }]);

    expect(waiting(second)).toEqual(["hw-de"]);

    const last = run(second, [{ kind: "synced", homework: "hw-de" }]);

    expect(waiting(last)).toEqual([]);
    expect(last.signal).toBe("synced");
  });

  it("keeps the confirmation until the last tick's moment is over", () => {
    const synced = run(Demo.initial, [
      { kind: "tick", homework: "hw-en" },
      { kind: "tick", homework: "hw-de" },
      { kind: "synced", homework: "hw-en" },
      { kind: "synced", homework: "hw-de" },
      { kind: "settled" },
    ]);

    expect(synced.signal).toBe("synced");
    expect(run(synced, [{ kind: "settled" }]).signal).toBe("none");
  });

  it("signs an absence once per line, however often it is pressed", () => {
    const [parents, teacher] = Demo.unsigned(0).signers.map(({ signer }) => signer);

    if (parents === undefined || teacher === undefined) return expect.fail("two have to sign");

    const early = run(Demo.initial, [{ kind: "sign", signer: teacher }]);
    expect(early.signed).toBe(0);

    const twice = run(early, [
      { kind: "sign", signer: parents },
      { kind: "sign", signer: parents },
    ]);

    expect(twice.signed).toBe(1);

    const all = run(twice, [
      { kind: "sign", signer: teacher },
      { kind: "sign", signer: teacher },
    ]);

    expect(Demo.unsigned(all.signed).excused).toBe(true);
  });

  it("fills a lesson's sheet from the same plan and homework as the day", () => {
    const sheet = Option.getOrThrow(Demo.sheet("en"));

    expect(sheet.lesson).toMatchObject({
      subject: "Englisch",
      hours: "11:30 bis 13:00",
      teacher: { now: "Wendt", was: "Oka" },
      note: "Vertretung",
      due: "Fällig zur nächsten Stunde: Fr,\u00A030.10., 8:00",
    });
    expect(sheet.homework.map(({ title }) => title)).toEqual(["Vokabeln Unit 6"]);
    expect(Option.getOrThrow(Demo.sheet("bi")).lesson.off).toBe("Entfall");
    // The lessons that only the sheets know give the wave no free period.
    expect(Demo.today.stops).toHaveLength(4);
  });

  it("keeps the lesson on its sheet while the sheet leaves", () => {
    const closed = run(Demo.initial, [{ kind: "open", lesson: "de" }, { kind: "close" }]);

    expect(closed).toMatchObject({ lesson: "de", sheetOpen: false });
  });
});
