import { assert, describe, it } from "@effect/vitest";
import { CivilTime } from "@stu/core";
import * as Schema from "effect/Schema";

import { DraftBase } from "./DraftBase.ts";

interface Draft {
  readonly title?: string;
  readonly description?: string;
  readonly dueOn?: CivilTime.PlainDate;
  readonly base?: Readonly<Record<string, string>>;
}

const date = Schema.decodeSync(CivilTime.PlainDate);
const began = { title: "Aufsatz", description: "Einleitung" };
const empty: Draft = {};

describe("a draft over an entry that changes", () => {
  const typed = DraftBase.touch(empty, { description: "Einleitung, Schluss" }, began);
  const elsewhere = { title: "Aufsatz Deutsch", description: "Einleitung. Quellen: Kapitel 3" };

  it("names the text that changed in a field the student typed in, and no other", () => {
    assert.deepStrictEqual(DraftBase.newer(typed, began), {});
    assert.deepStrictEqual(DraftBase.newer(typed, elsewhere), {
      description: "Einleitung. Quellen: Kapitel 3",
    });
  });

  it("keeps the first text while the student types on", () => {
    const more = DraftBase.touch(typed, { description: "Schluss" }, elsewhere);

    assert.deepStrictEqual(more, { description: "Schluss", base: { description: "Einleitung" } });
  });

  it("says nothing of a text that is gone, or that is what the student typed", () => {
    assert.deepStrictEqual(DraftBase.newer(typed, { ...began, description: "" }), {});
    assert.deepStrictEqual(
      DraftBase.newer(typed, { ...began, description: "Einleitung, Schluss" }),
      {},
    );
  });

  it("follows the entry again once the student takes the other text", () => {
    assert.deepStrictEqual(DraftBase.take(typed, "description"), { base: {} });
  });

  it("asks once: a kept text is quiet until the entry changes again", () => {
    const kept = DraftBase.keep(typed, "description", elsewhere);

    assert.deepStrictEqual(DraftBase.newer(kept, elsewhere), {});
    assert.deepStrictEqual(DraftBase.newer(kept, { ...elsewhere, description: "Neu" }), {
      description: "Neu",
    });
  });

  it("measures what was typed after a save against what the save wrote", () => {
    const now = { ...typed, description: "Einleitung, Schluss, Fazit" };

    assert.deepStrictEqual(DraftBase.since(typed, now, { description: now.description }), {
      base: { description: "Einleitung, Schluss" },
    });
  });

  // The saved homework opens for editing with what was typed during its save.
  it("gives a new entry's draft a base once it was saved", () => {
    const submitted: Draft = { title: "Aufsatz", description: "Einleitung" };
    const now: Draft = { title: "Aufsatz", description: "Einleitung, Schluss" };

    assert.deepStrictEqual(
      DraftBase.since(submitted, now, { description: "Einleitung, Schluss" }),
      {
        base: { description: "Einleitung" },
      },
    );
    assert.deepStrictEqual(DraftBase.since({ title: "Aufsatz" }, now, { description: "Neu" }), {
      base: { description: "" },
    });
  });

  it("has nothing to compare for a new entry, or a draft an older app kept", () => {
    assert.deepStrictEqual(DraftBase.touch(empty, { title: "Neu" }, undefined), { title: "Neu" });
    assert.deepStrictEqual(DraftBase.newer({ ...empty, title: "Alt" }, began), {});
  });
});

describe("DraftBase.typedSince", () => {
  const submitted: Draft = { title: "Versuchsprotokoll", dueOn: date("2026-11-20") };

  it("keeps nothing when the draft still holds what was saved, the same date read again included", () => {
    assert.deepStrictEqual(
      DraftBase.typedSince(
        submitted,
        {
          title: "Versuchsprotokoll",
          dueOn: date("2026-11-20"),
        },
        true,
      ),
      {},
    );
  });

  // Refused, the entry still holds the text from before, which is no other device's.
  it("measures what was typed on after a refused save against the text it began from", () => {
    const began = { title: "Neu", base: { title: "Alt" } };
    const typed = DraftBase.typedSince(began, { ...began, title: "Neu und mehr" }, false);

    assert.deepStrictEqual(typed, { title: "Neu und mehr", base: { title: "Alt" } });
    assert.deepStrictEqual(DraftBase.newer(typed, { title: "Alt" }), {});
  });

  // A saved field that stayed touched would overwrite another device's newer value at the next save.
  it.each([
    [
      "typed on after the press",
      { ...submitted, title: "Versuchsprotokoll, mit Skizze" },
      { title: "Versuchsprotokoll, mit Skizze", base: { title: "Versuchsprotokoll" } },
    ],
    [
      "touched another field after the press",
      { ...submitted, description: "Skizze" },
      { description: "Skizze", base: { description: "" } },
    ],
    [
      "picked another date",
      { ...submitted, dueOn: date("2026-11-21") },
      { dueOn: date("2026-11-21") },
    ],
  ])("keeps only what the student %s", (_, now, typed) => {
    assert.deepStrictEqual(DraftBase.typedSince(submitted, now, true), typed);
  });
});
