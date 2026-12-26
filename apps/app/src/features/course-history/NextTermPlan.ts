import {
  CivilTime,
  Closure,
  Course,
  Enrollment,
  ImportStatus,
  Lesson,
  Notebook,
  School,
  Term,
  type TermChange,
} from "@stu/core";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import { gte } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Atom from "effect/reactivity/Atom";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { GrantedCourses } from "./GrantedCourses.ts";

// The lessons of the Halbjahr that follows a Kurswahl, by which `TermChange` tells whether the student's
// courses go on into it.

export * as NextTermPlan from "./NextTermPlan.ts";

export interface Held {
  /** The lessons from the first such Halbjahr on that isn't over, none where there is no such one. */
  readonly plan: TermChange.Held["plan"];
  /**
   * A course's lessons are still on their way, or can't come before the server confirmed a choice made
   * offline, so one without a lesson may have some.
   */
  readonly arriving: boolean;
  /** The school's day at its import's last read (`Enrollment.lastRead`). */
  readonly lastRead: Option.Option<CivilTime.PlainDate>;
}

export const none: Held = {
  plan: { lessons: [], closures: [], coveredUntil: undefined },
  arriving: false,
  lastRead: Option.none(),
};

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  school: DeviceSchema.decodeView(School.Row),
  term: DeviceSchema.decodeView(Term.Row),
  enrollment: DeviceSchema.decodeView(Enrollment.Row),
  lesson: Schema.decodeUnknownEffect(
    Schema.Array(
      Schema.Struct({
        courseId: Course.Id,
        date: CivilTime.PlainDate,
        status: Schema.Literals(["Regular", "Changed", "Cancelled", "Added"]),
      }),
    ),
  ),
  closure: DeviceSchema.decodeView(Closure.Row),
  status: DeviceSchema.decodeView(ImportStatus.Row),
};

const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return none;

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.schoolId);

  const terms = inSchool(yield* Effect.flatMap(db.select().from(Device.Term), decode.term)).map(
    (row) => ({ id: row.id, row: Struct.omit(row, ["space", "id"]) }),
  );

  const enrollments = (yield* Effect.flatMap(
    db.select().from(Device.Enrollment),
    decode.enrollment,
  )).filter((row) => row.space === notebook.id);

  const closures = inSchool(
    yield* Effect.flatMap(db.select().from(Device.Closure), decode.closure),
  );

  const status = Option.fromNullishOr(
    inSchool(yield* Effect.flatMap(db.select().from(Device.ImportStatus), decode.status)).find(
      (row) => row.id === notebook.schoolId,
    ),
  );

  const [school] = inSchool(yield* Effect.flatMap(db.select().from(Device.School), decode.school));
  const lastRead = Enrollment.lastRead(school, status);

  // Later ones follow in the same school year, so the first has the earliest day.
  const from = terms
    .flatMap((term) =>
      Option.isNone(Enrollment.before(enrollments, terms, term)) ||
      Enrollment.endedBy(term.row, lastRead)
        ? []
        : [CivilTime.format(term.row.dates.start)],
    )
    .sort()[0];

  if (from === undefined) return { ...none, lastRead };

  const lessons = yield* Effect.flatMap(
    db
      .selectDistinct({
        courseId: Device.Lesson.courseId,
        date: Device.Lesson.date,
        status: Device.Lesson.status,
      })
      .from(Device.Lesson)
      .where(gte(Device.Lesson.date, from)),
    decode.lesson,
  );

  const spaces = yield* SyncClient.spaces.run();
  const granted = yield* GrantedCourses.read(notebook.id);

  return {
    plan: {
      lessons,
      closures,
      coveredUntil: Option.getOrUndefined(Option.map(status, (row) => row.coveredUntil)),
    },
    arriving:
      spaces.some((space) => space.kind === Course.Space.name && space.arriving) ||
      enrollments.some(({ courseIds }) => courseIds.some((id) => !granted.has(id))),
    lastRead,
  } satisfies Held;
});

export const query = SyncQuery.read({
  tables: [
    Notebook.Row,
    School.Row,
    Term.Row,
    Enrollment.Row,
    Lesson.Row,
    Closure.Row,
    ImportStatus.Row,
  ],
  queries: [SyncClient.spaces],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

/** {@link Held}, again whenever a table it reads changes. */
export const reading = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), query)(),
);
