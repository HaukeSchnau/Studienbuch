import { CivilTime, CourseHistory, Enrollment, Notebook, Studienbuch } from "@stu/core";
import { SyncClient } from "@stu/sync/client";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { NextTermPlan } from "../course-history/NextTermPlan.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { KeysState } from "../keys/KeysState.ts";
import { NotebookKeys } from "../keys/NotebookKeys.ts";
import { Onboarding } from "../onboarding/Onboarding.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";

// What the app does by itself about a Halbjahr nobody answered for: after two school weeks it saves
// the courses it has been showing, and once the Halbjahr is over it notes them in the notebook.

export * as TermChangeState from "./TermChangeState.ts";

// What this device showed lives in the account's own database, as the drafts do.
const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

const Shown = Schema.Struct({
  termId: Schema.optionalKey(Schema.String),
  on: Schema.optionalKey(CivilTime.PlainDate),
});

/** When this device first showed the slip (`Onboarding.Shown`). */
export const shown = Atom.family((accountId: string) =>
  Kept.atom({
    runtime: runtime(accountId),
    key: "term-change-shown",
    schema: Shown,
    empty: {},
  }),
);

/** What the app owes the notebook by its last pull, at `syncedAt` in epoch milliseconds. */
export interface Owed {
  readonly notebook: Notebook.Id;
  readonly syncedAt: number;
  /** The unanswered Halbjahr's courses, from the day the app may save them. */
  readonly kurswahl: Option.Option<Enrollment.Row>;
  /** The courses of the Halbjahre that ended without an answer. */
  readonly ended: ReadonlyArray<Enrollment.Row>;
}

/** How old a pull may be for the app to act on it, in milliseconds. */
const fresh = 60_000;

/** {@link Owed} by what the device holds. None until a pull is over, so a start reads nothing for it. */
export const owed = Atom.family((accountId: string) =>
  Atom.make((get): Option.Option<Owed> =>
    Option.gen(function* () {
      const { at, timeZone } = yield* get(DeviceStatus.now(accountId));
      const spaces = yield* AsyncResult.value(get(DeviceStatus.spaces(accountId)));
      const space = spaces.find(({ kind }) => kind === Notebook.Space.name);

      // The notebook counts as synced from a pull's first page on, and the school's plan may come later.
      const pulling = AsyncResult.getOrElse(get(DeviceStatus.pulling(accountId)), () => true);

      if (pulling || space === undefined || space.syncedAt === null) return yield* Option.none();

      const syncedAt = DateTime.toEpochMillis(space.syncedAt);

      if (at - syncedAt > fresh) return yield* Option.none();

      const reading = yield* AsyncResult.value(get(OnboardingState.reading(accountId)));
      const { plan } = yield* AsyncResult.value(get(NextTermPlan.reading(accountId)));
      const seen = yield* AsyncResult.value(get(shown(accountId)));

      if (reading._tag !== "Ready") return yield* Option.none();

      return {
        notebook: reading.snapshot.id,
        syncedAt,
        kurswahl: Onboarding.unanswered(
          reading.snapshot,
          plan,
          seen,
          CivilTime.momentIn(syncedAt, timeZone).date,
        ),
        ended: get(OnboardingState.ended(accountId)),
      };
    }),
  ).pipe(Atom.withEquality(Equal.equals)),
);

// As the outbox stores a command's arguments. `courseHistory.note` takes the same.
const decodeArgs = Schema.decodeUnknownOption(Schema.toCodecJson(Enrollment.carry.args));

const commandOf = (name: string, { termId, gradeLevel, classId, courseIds }: Enrollment.Row) =>
  [name, termId, gradeLevel, classId, ...courseIds].join(" ");

/**
 * Writes what is owed, right after a pull and while connected. Both commands write only where nothing
 * stands yet, as they may reach the server days later. `unlocked`: the device can write the history.
 */
export const write = Effect.fn("TermChangeState.write")(function* (
  { notebook, syncedAt, kurswahl, ended }: Owed,
  unlocked: boolean,
) {
  const sync = yield* SyncClient.Service;
  const { connection } = yield* sync.status.get;

  if (connection !== "online" || (yield* Clock.currentTimeMillis) - syncedAt > fresh) return;

  // The server would only refuse the same once more. After a pull something else may be owed.
  const refused = new Set(
    (yield* SyncClient.refusals.run()).flatMap(({ name, args }) =>
      Studienbuch.shownIn("automatic")({ name })
        ? Option.toArray(Option.map(decodeArgs(args), (row) => commandOf(name, row)))
        : [],
    ),
  );

  const isNew = (name: string) => (row: Enrollment.Row) => !refused.has(commandOf(name, row));
  const unanswered = Option.filter(kurswahl, isNew(Enrollment.carry.name));

  if (Option.isSome(unanswered)) {
    yield* sync
      .mutate(Enrollment.carry, { notebook, ...unanswered.value })
      .pipe(
        Effect.catch(({ _tag: reason }) =>
          Effect.logWarning("The courses of an unanswered Halbjahr weren't saved", { reason }),
        ),
      );
  }

  if (!unlocked) return;

  yield* OnboardingState.note(notebook, ended.filter(isNew(CourseHistory.note.name)));
});

/** Writes what the app owes ({@link write}) after each pull, while the account is signed in. */
export const settle = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    Option.match(get(owed(accountId)), {
      onNone: () => Effect.void,
      onSome: (each) =>
        AccountEngine.inEngineScope(
          write(
            each,
            Option.contains(NotebookKeys.unlocked(get(KeysState.status(accountId))), true),
          ),
        ),
    }),
  ),
);
