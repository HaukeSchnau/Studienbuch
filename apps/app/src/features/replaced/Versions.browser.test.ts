import { expect, it } from "@effect/vitest";
import { Absence, Grade, Homework, Notebook } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { AccountEngineTesting } from "../../infra/runtime/AccountEngineTesting.ts";
import { AbsencesState } from "../absences/AbsencesState.ts";
import { GradesState } from "../grades/GradesState.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";

const notebook = Notebook.Id.make("nb-lena");
const onScreen = "1b4e28ba-2fa1-41d2-883f-0016d3cca427";
const changed = "6f9619ff-8b86-4011-b42d-00c04fc964ff";

const signature = {
  id: "9b2f1c1e-6c0b-4b51-9c0e-3f1f5d9b7a10",
  strokes: "M120 210l3 -2",
  signedOn: "2026-11-05",
};

const photo = {
  blob: "a".repeat(64),
  key: "k".repeat(43),
  type: "image/jpeg",
  width: 1536,
  height: 2048,
};

type Engine = AccountEngineTesting.Offline;

/** Both entries as an area's screen reads them. */
const shown = Effect.fnUntraced(function* <R, A extends { readonly id: string }, E>(
  engine: Engine,
  reading: Atom.Atom<AsyncResult.AsyncResult<Option.Option<R>, E>>,
  entries: (held: R) => ReadonlyArray<A>,
) {
  engine.registry.mount(reading);
  const held = yield* AtomRegistry.getResult(engine.registry, reading);
  const all = Option.match(held, { onNone: () => [], onSome: entries });
  const [seen, now] = [onScreen, changed].map((id) => all.find((each) => each.id === id));

  return seen === undefined || now === undefined
    ? yield* Effect.die("The device didn't read both entries")
    : { seen, now };
});

const areas: ReadonlyArray<
  readonly [
    area: string,
    table: AccountEngineTesting.Pulled[1],
    row: object,
    remove: (accountId: string, engine: Engine) => Effect.Effect<unknown>,
  ]
> = [
  [
    "homework",
    Homework.Row.name,
    {
      courseId: "ma",
      title: "Aufsatz",
      description: "Einleitung",
      dueOn: "2026-11-05",
      attachments: [photo],
    },
    Effect.fnUntraced(function* (accountId, engine) {
      const reading = HomeworkState.reading(accountId);
      const { seen, now } = yield* shown(engine, reading, (held) => held.homework);
      const remove = HomeworkState.remove(accountId);
      engine.registry.set(remove, { notebook, id: seen.id, seen });
      yield* engine.result(remove);
      engine.registry.set(remove, { notebook, id: now.id, seen: { ...now, photos: [] } });
      yield* engine.result(remove);
    }, Effect.orDie),
  ],
  [
    "grade",
    Grade.Row.name,
    {
      courseId: "ma",
      termId: "2026-1",
      kind: "Written",
      value: 9,
      date: "2026-09-10",
      note: "Stochastik",
    },
    Effect.fnUntraced(function* (accountId, engine) {
      const reading = GradesState.reading(accountId);
      const { seen, now } = yield* shown(engine, reading, (held) => held.grades);
      const remove = GradesState.remove(accountId);
      const open = () => true;
      engine.registry.set(remove, { notebook, seen, open });
      yield* engine.result(remove);
      engine.registry.set(remove, { notebook, seen: { ...now, note: undefined }, open });
      yield* engine.result(remove);
    }, Effect.orDie),
  ],
  [
    "absence",
    Absence.Row.name,
    {
      termId: "2026-1",
      days: { start: "2026-09-10", end: "2026-09-10" },
      reason: "Krank",
      courses: [{ courseId: "ma", lessons: ["2026-09-10"] }],
      parentSignature: signature,
      teacherSignatures: { ma: signature },
      classTeacherSignature: signature,
    },
    Effect.fnUntraced(function* (accountId, engine) {
      const reading = AbsencesState.reading(accountId);
      const { seen, now } = yield* shown(engine, reading, (held) => held.absences);
      const remove = AbsencesState.remove(accountId);
      engine.registry.set(remove, { notebook, seen });
      yield* engine.result(remove);
      const { teacherSignatures: _later, ...before } = now;
      engine.registry.set(remove, { notebook, seen: before });
      yield* engine.result(remove);
    }, Effect.orDie),
  ],
];

// The question stands, and another device's change comes in before "Löschen".
it.effect.each(areas)(
  "a deleted %s is kept for a card only where it held more than the screen showed",
  ([area, table, row, remove]) =>
    Effect.gen(function* () {
      const accountId = `asked-first-${area}`;

      const engine = yield* AccountEngineTesting.offline(accountId, [
        [notebook, table, onScreen, row],
        [notebook, table, changed, row],
      ]);

      yield* remove(accountId, engine);

      const waiting = yield* engine.result(
        Atom.runtime(AccountEngine.app(accountId)).atom(SyncClient.pending.run()),
      );

      expect(waiting.map(({ lost }) => (lost ?? []).map(({ id, part }) => [id, part]))).toEqual([
        [],
        [[changed, []]],
      ]);
    }).pipe(Effect.scoped),
);
