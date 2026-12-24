import { describe, expect, it } from "@effect/vitest";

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
});
