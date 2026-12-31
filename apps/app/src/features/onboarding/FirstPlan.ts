import { CivilTime, School, Timetable } from "@stu/core";
import { SyncClient, SyncQuery } from "@stu/sync/client";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { TimetableState } from "../school-timetable/TimetableState.ts";

// What the end of the first start may say about the timetable. The lessons lie in the spaces of the
// courses, which open to the device only once the server has the Kurswahl, so they come after it.

export * as FirstPlan from "./FirstPlan.ts";

/** "Here" and "Missing" are certain. "Unknown" is neither yet. */
export type State = "Here" | "Missing" | "Unknown";

/** What the device holds of the timetable from today on, and of the school's space. */
export interface Held {
  readonly plan: Pick<Timetable.Plan<Timetable.Timed>, "lessons" | "closures" | "coveredUntil">;
  /** The device holds the school's space whole, as the server listed it. */
  readonly schoolWhole: boolean;
}

const aYear = 366;

/**
 * The import writes its Stand in one step with its first lessons, so a school's space that arrived
 * whole without one is the server's word that there is no timetable. With a Stand and no lesson
 * nobody can tell: the lessons may be on their way, or start after the holidays.
 */
export const on = ({ plan, schoolWhole }: Held, today: CivilTime.PlainDate): State => {
  const ahead = { start: today, end: CivilTime.addDays(today, aYear) };

  if (Timetable.takingPlace(plan, ahead).length > 0) return "Here";

  return schoolWhole && plan.coveredUntil === undefined && plan.lessons.length === 0
    ? "Missing"
    : "Unknown";
};

/** Read together, or a Stand that arrived with the last of the school's rows could be overlooked. */
export const query = SyncQuery.read({
  tables: [],
  queries: [TimetableState.query, SyncClient.spaces],
  run: Effect.fnUntraced(function* (from: string) {
    const reading = yield* TimetableState.query.run(from);
    const spaces = yield* SyncClient.spaces.run();
    const schools = spaces.filter((space) => space.kind === School.Space.name);

    return Option.map(reading, ({ plan }): Held => ({
      plan,
      schoolWhole: schools.length > 0 && schools.every((space) => !space.arriving),
    }));
  }),
});

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

const held = Atom.family(
  ({ accountId, from }: { readonly accountId: string; readonly from: string }) =>
    SyncQuery.family(runtime(accountId), query)(from),
);

const state = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Option.match(get(DeviceStatus.today(accountId)), {
      onNone: () => AsyncResult.initial<State>(true),
      onSome: (today) =>
        AsyncResult.map(
          get(held({ accountId, from: CivilTime.format(today) })),
          Option.match({ onNone: (): State => "Unknown", onSome: (value) => on(value, today) }),
        ),
    }),
  ),
);

/**
 * How long the end waits for the lessons before it says nothing about them. They took up to 1.4 seconds
 * with a round trip of 300 ms, and up to 2.3 from a busy server.
 */
const patience = "2500 millis";

/**
 * The one answer of the end of the first start: the first certain one, else "Unknown" once
 * {@link patience} is over. It stays as it is, because a sentence mustn't change while it is read.
 */
export const answer = Atom.family((accountId: string) =>
  runtime(accountId).atom((get) =>
    get.streamResult(state(accountId)).pipe(
      Stream.filter((each) => each !== "Unknown"),
      Stream.runHead,
      Effect.timeoutOption(patience),
      Effect.map((first): State => Option.getOrElse(Option.flatten(first), () => "Unknown")),
      // A device that can't read its rows doesn't know either.
      Effect.catchCause(() => Effect.succeed<State>("Unknown")),
    ),
  ),
);
