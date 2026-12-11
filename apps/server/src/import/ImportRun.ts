/**
 * One import run (m2-import-path.md, "The model"): lease, reservation, one snapshot, store, import,
 * and the school's rows with the checkpoint in one transaction, or nothing. It records its outcome
 * and never fails. What it records names reads by kind and failures by tag, never a body or a name.
 */
import {
  type ConfigurationError,
  WebUntisClient,
  type WebUntisError,
  withSchoolYear,
} from "@schnau/webuntis-api";
import {
  AppDataSchema,
  ExamsSchema,
  SchoolyearSchema,
  TimeGridSchema,
  TimetableFilterSchema,
  type TimetableResourceType,
} from "@schnau/webuntis-api/schemas";
import { CivilTime, School, type SchoolYear } from "@stu/core";
import * as Arr from "effect/Array";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Ref from "effect/Ref";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Database } from "../infra/database/Database.ts";
import type { LiveWebUntis } from "../infra/webuntis/LiveWebUntis.ts";
import { RecordedWebUntis } from "../infra/webuntis/RecordedWebUntis.ts";
import { Schools } from "../school/Schools.ts";
import { Policy } from "./corpus/Policy.ts";
import { Metrics } from "./evaluation/Metrics.ts";
import { Truth } from "./evaluation/Truth.ts";
import { Lease } from "./Lease.ts";
import { NaiveImport } from "./NaiveImport.ts";
import { Plan } from "./Plan.ts";
import { SchoolProfile } from "./profiles/SchoolProfile.ts";
import { Projection } from "./Projection.ts";
import { SchoolImport } from "./SchoolImport.ts";
import { SelfCheck } from "./SelfCheck.ts";
import { SourceStore } from "./source/SourceStore.ts";

export * as ImportRun from "./ImportRun.ts";

/**
 * Requests a school's import may reserve in one school-local day. The cap counts the import's
 * runs only, not live tests or captures, which pause it.
 */
export const dailyCap = 3000;

/** How much newer a snapshot must be before the Stand moves, because each write wakes every device. */
export const statusStep = Duration.minutes(30);

export interface Options {
  readonly profile: SchoolProfile.SchoolProfile;
  /** The nightly run, which alone creates courses and offerings. */
  readonly nightly: boolean;
  /** The most requests the run may send, reserved before its first. */
  readonly maximum: number;
  /**
   * A connection to WebUntis for this run alone, built once its requests are reserved. It sends
   * each request through `gate`, which refuses it past the reservation, the deadline or a lost
   * session.
   */
  readonly source: (
    gate: LiveWebUntis.Gate<Refused>,
  ) => Layer.Layer<WebUntisClient, WebUntisError | ConfigurationError>;
}

export const Outcome = Schema.Literals([
  /** The snapshot's rows, checkpoint and Stand are published. */
  "Published",
  /** The checkpoint moved and no row was written, because the profile doesn't publish yet. */
  "Dark",
  /** A read failed, so the run published nothing. */
  "Incomplete",
  /**
   * WebUntis lists no school year that holds or follows today, as in the summer before it lists
   * the next. The run read the year list only and published nothing, and the Stand stays.
   */
  "BetweenYears",
  /**
   * WebUntis ended the session, or the run would have had to log in again: someone else may use
   * the account. Nothing was sent after it, and nothing published.
   */
  "SessionLost",
  /** WebUntis refused the password. Nothing was published. */
  "CredentialsRefused",
  /** Another run's checkpoint landed first, so this one rolled back. */
  "Superseded",
  /** The lease's deadline came first. */
  "TimedOut",
  /** The import or the publish failed. Nothing was published. */
  "Failed",
  /** Another run held the lease. */
  "Busy",
  /** The import is paused. */
  "Paused",
  /** The day's requests are reserved already. */
  "OverBudget",
]);

export type Outcome = typeof Outcome.Type;

const Counts = Schema.Struct({ written: Schema.Int, removed: Schema.Int });

/** What a run did, in counts, read kinds, field paths and tags. */
export const Report = Schema.Struct({
  /** Reads by kind, such as `<year>/entries/CLASS/<id>`, and how they went. */
  reads: Schema.Record(Schema.String, Schema.Struct({ ok: Schema.Int, failed: Schema.Int })),
  /** Failed reads by error tag. */
  failures: Schema.Record(Schema.String, Schema.Int),
  /** Fields of the reads that no rule names, which the store dropped, by read kind and path. */
  drift: Schema.Array(Schema.String),
  versionsStored: Schema.Int,
  versionsPruned: Schema.Int,
  /** Rows the publish wrote and removed, by table. */
  rows: Schema.Record(Schema.String, Counts),
  /** Lessons and closures waiting for the next snapshot. */
  pending: Schema.Int,
  unattributed: Schema.Int,
  /** Rows their tables refused, which stayed out of the publish. */
  rejected: Schema.Int,
  /** Reads the import asked for that the run's snapshot lacked: a plan the import outgrew. */
  unplanned: Schema.Array(Schema.String),
  /** The tag of a failure that ended the run, never its message, which can quote a value. */
  failure: Schema.optional(Schema.String),
  /** The session was lost after the publish, which stands. The import's pause counts it. */
  sessionLost: Schema.optional(Schema.Boolean),
});

export type Report = typeof Report.Type;

const encodeReport = Schema.encodeEffect(Schema.fromJsonString(Report));
const decodeOutcome = Schema.decodeUnknownEffect(Outcome);

const emptyReport: Report = {
  reads: {},
  failures: {},
  drift: [],
  versionsStored: 0,
  versionsPruned: 0,
  rows: {},
  pending: 0,
  unattributed: 0,
  rejected: 0,
  unplanned: [],
};

export interface Ran {
  readonly outcome: Outcome;
  /** The run's row, absent when it never got the lease. */
  readonly run: Option.Option<string>;
  readonly report: Report;
}

/** A request past the reservation, refused before it was sent. */
export class OverReservation extends Schema.TaggedError<
  OverReservation,
  { readonly brand: unique symbol }
>()("ImportRun.OverReservation", {}) {}

/** A request after the lease's deadline or the reservation's day, refused before it was sent. */
export class PastDeadline extends Schema.TaggedError<
  PastDeadline,
  { readonly brand: unique symbol }
>()("ImportRun.PastDeadline", {}) {}

/** A request after the session was lost, refused before it was sent. */
export class SessionLost extends Schema.TaggedError<
  SessionLost,
  { readonly brand: unique symbol }
>()("ImportRun.SessionLost", {}) {}

/** Why a request stayed unsent. */
export type Refused = OverReservation | PastDeadline | SessionLost;

/** The plan has more views than the reservation has requests left, so none of them is read. */
class PlanTooLarge extends Schema.TaggedError<PlanTooLarge, { readonly brand: unique symbol }>()(
  "ImportRun.PlanTooLarge",
  {},
) {}

/** Another run's checkpoint landed after this run read its own. */
class Superseded extends Schema.TaggedError<Superseded, { readonly brand: unique symbol }>()(
  "ImportRun.Superseded",
  {},
) {}

/** WebUntis answered a timetable with errors, so it may lack lessons it didn't say it lacks. */
class AnsweredWithErrors extends Schema.TaggedError<
  AnsweredWithErrors,
  { readonly brand: unique symbol }
>()("ImportRun.AnsweredWithErrors", {}) {}

/** A read that failed, so the snapshot is incomplete. */
class ReadFailed extends Schema.TaggedError<ReadFailed, { readonly brand: unique symbol }>()(
  "ImportRun.ReadFailed",
  {},
) {}

/**
 * Admits one request at a time while the run is within its reservation, before `until` and while
 * its session holds, and counts what it admitted. Every request is checked before it is sent.
 */
export const dispatch = Effect.fn("ImportRun.dispatch")(function* (
  reserved: number,
  until: DateTime.Utc,
) {
  const sent = yield* Ref.make(0);
  const lost = yield* Ref.make(false);
  const refused = yield* Ref.make(false);

  const admit = Effect.gen(function* () {
    if (yield* Ref.get(lost)) return yield* SessionLost.make();

    if (!DateTime.isLessThan(yield* DateTime.now, until)) return yield* PastDeadline.make();

    const admitted = yield* Ref.modify(sent, (count) =>
      count < reserved ? [true, count + 1] : [false, count],
    );

    if (!admitted) return yield* OverReservation.make();
  });

  return {
    gate: { admit, lose: Ref.set(lost, true) } satisfies LiveWebUntis.Gate<Refused>,
    /** WebUntis refused the password. */
    refuse: Ref.set(refused, true),
    /** What the account did to the run. It outranks any outcome the run reached after it. */
    account: Effect.map(
      Effect.all([Ref.get(refused), Ref.get(lost)], { concurrency: 1 }),
      ([isRefused, isLost]): Option.Option<Outcome> =>
        isRefused
          ? Option.some("CredentialsRefused")
          : isLost
            ? Option.some("SessionLost")
            : Option.none(),
    ),
    sent: Ref.get(sent),
  };
});

/**
 * When the school's date at `instant` ends. A run's reservation counts against that date, so its
 * requests stop there.
 */
export const endOfDay = (school: School.Row, instant: DateTime.Utc) =>
  DateTime.makeZonedUnsafe(instant, { timeZone: school.timeZone }).pipe(
    DateTime.add({ days: 1 }),
    DateTime.startOf("day"),
    DateTime.toUtc,
  );

/** Until when a run that started at `startedAt` may send: its lease's end, or its day's. */
export const sendsUntil = (school: School.Row, startedAt: DateTime.Utc, leaseUntil: DateTime.Utc) =>
  DateTime.min(leaseUntil, endOfDay(school, startedAt));

interface Tagged {
  readonly _tag: string;
}

const tagOf = (error: Tagged) => error._tag;

/** The budget's lock, until the transaction ends. */
const holdBudget = (school: School.Id) =>
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) =>
      sql`select pg_advisory_xact_lock(hashtextextended(${`studienbuch.import-budget:${school}`}, 0))`,
  );

/**
 * Writes the run's row with its reservation, if the school's reservations of `date` stay within
 * the cap, and otherwise one that reserves nothing. Reservations of one school take turns, so two
 * runs can't both take the day's last requests.
 */
export const reserve = Effect.fn("ImportRun.reserve")(function* (input: {
  readonly school: School.Id;
  readonly date: CivilTime.PlainDate;
  readonly nightly: boolean;
  readonly maximum: number;
  readonly startedAt: DateTime.Utc;
}) {
  const sql = yield* SqlClient.SqlClient;
  const date = CivilTime.format(input.date);
  const startedAt = DateTime.toDateUtc(input.startedAt);

  return yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* holdBudget(input.school);

      const [used] = yield* sql<{ readonly reserved: number }>`
          select coalesce(sum(reserved), 0)::int as reserved from import_run
          where school_id = ${input.school} and date = ${date}::date
        `;

      const fits = (used?.reserved ?? 0) + input.maximum <= dailyCap;

      const [row] = yield* sql<{ readonly id: string }>`
          insert into import_run (id, school_id, date, nightly, started_at, reserved, outcome, ended_at)
          values (
            gen_random_uuid(), ${input.school}, ${date}::date, ${input.nightly}, ${startedAt},
            ${fits ? input.maximum : 0}, ${fits ? null : "OverBudget"}, ${fits ? null : startedAt}
          )
          returning id::text as id
        `;

      return { id: row?.id ?? "", fits };
    }),
  );
}, Effect.orDie);

const json = <S extends Schema.Top>(schema: S) => Schema.encodeEffect(Schema.toCodecJson(schema));

const encodeYears = json(Schema.Array(SchoolyearSchema));
const encodeAppData = json(AppDataSchema);
const encodeTimeGrid = json(TimeGridSchema);
const encodeFilter = json(TimetableFilterSchema);
const encodeExams = json(ExamsSchema);
const decodeJson = Schema.decodeUnknownEffect(Schema.Json);
const decodeDate = Schema.decodeOption(CivilTime.PlainDate);
const ImportResultJson = Schema.toCodecJson(SchoolImport.ImportResult);
const decodePrevious = Schema.decodeUnknownEffect(ImportResultJson);

const decodePending = Schema.decodeUnknownEffect(
  Schema.toCodecJson(Schema.Array(Projection.Candidate)),
);

const encodePrevious = Schema.encodeEffect(Schema.fromJsonString(SchoolImport.ImportResult));

const encodePending = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Projection.Candidate)),
);

const directories = [
  "CLASS",
  "TEACHER",
  "SUBJECT",
  "ROOM",
] as const satisfies ReadonlyArray<TimetableResourceType>;

interface Failure {
  readonly read: string;
  readonly tag: string;
}

/** Collects the reads that answered, as JSON, and the ones that didn't, by kind and tag. */
const reader = () => {
  const reads: Array<SourceStore.Read> = [];
  const failures: Array<Failure> = [];

  const read = <A, E1 extends Tagged, E2 extends Tagged>(
    path: string,
    request: Effect.Effect<A, E1>,
    toJson: (value: A) => Effect.Effect<Schema.Json, E2>,
    range?: SourceStore.Read["range"],
  ) =>
    request.pipe(
      Effect.flatMap((value) => Effect.map(toJson(value), (body) => ({ value, body }))),
      Effect.matchEffect({
        onFailure: (error) =>
          Effect.sync(() => {
            failures.push({ read: Policy.readKind(path), tag: tagOf(error) });

            return Option.none<A>();
          }),
        onSuccess: ({ value, body }) =>
          Effect.sync(() => {
            reads.push(range === undefined ? { path, body } : { path, range, body });

            return Option.some(value);
          }),
      }),
    );

  return { reads, failures, read };
};

/** The school year a run reads, and the days it reads of it. */
interface YearRead {
  readonly id: number;
  /** The year's first and last day, which its directories are read for. */
  readonly start: string;
  readonly end: string;
  /** The first and last day it reads of the year. */
  readonly first: string;
  readonly last: string;
  readonly days: CivilTime.DateRange;
}

/** The year a run reads, none between years, or years the profile's calendar can't tell apart. */
type YearChoice = Result.Result<Option.Option<YearRead>, Plan.CalendarMismatch>;

const noYear: YearChoice = Result.succeed(Option.none());

/**
 * One view of the window as WebUntis sent it. An answer with WebUntis's errors fails, because it
 * may lack lessons it doesn't say it lacks.
 */
const viewRead = (
  read: ReturnType<typeof reader>["read"],
  client: WebUntisClient["Service"],
  year: YearRead,
  resourceType: "CLASS" | "STUDENT",
  resource: number,
) =>
  read(
    RecordedWebUntis.paths.entries(year.id, resourceType, resource),
    withSchoolYear(year.id)(
      client.timetable.getEntriesForResources(
        { resourceType, resources: [resource], start: year.first, end: year.last },
        { raw: true },
      ),
    ).pipe(
      Effect.flatMap(
        ([answer]): Effect.Effect<unknown, ReadFailed | AnsweredWithErrors | WebUntisError> => {
          if (answer === undefined) return Effect.fail(ReadFailed.make());

          if (Result.isFailure(answer.result)) return Effect.fail(answer.result.failure);

          return answer.result.success.errors.length > 0
            ? Effect.fail(AnsweredWithErrors.make())
            : Effect.succeed(answer.raw);
        },
      ),
    ),
    decodeJson,
    { start: year.first, end: year.last },
  );

/** The year's directories, by `directories`' kinds; the class directory if it answered. */
const readDirectories = Effect.fn("ImportRun.readDirectories")(function* (
  read: ReturnType<typeof reader>["read"],
  client: WebUntisClient["Service"],
  year: YearRead,
) {
  const [classes] = yield* Effect.forEach(
    directories,
    (resourceType) =>
      read(
        RecordedWebUntis.paths.filter(year.id, resourceType),
        withSchoolYear(year.id)(
          client.timetable.getFilter({ resourceType, start: year.start, end: year.end }),
        ),
        encodeFilter,
      ),
    { concurrency: 1 },
  );

  return Option.flatMap(Option.fromUndefinedOr(classes), (each) => each);
});

/**
 * The views of the classes `Plan.classes` names over the days `year` reads. A plan with more views
 * than `left` requests reads none of them and fails.
 */
const readViews = Effect.fn("ImportRun.readViews")(function* (input: {
  readonly reading: ReturnType<typeof reader>;
  readonly client: WebUntisClient["Service"];
  readonly left: Effect.Effect<number>;
  readonly profile: SchoolProfile.SchoolProfile;
  readonly previous: SchoolImport.ImportResult;
  readonly directory: ReadonlyArray<{ readonly id: number; readonly shortName: string }>;
  readonly schoolYear: SchoolYear.Id;
  readonly year: YearRead;
  /** The day the import over these reads takes as today. */
  readonly today: CivilTime.PlainDate;
}) {
  const { reading, client, year } = input;

  const { views } = Plan.classes({
    profile: input.profile,
    previous: input.previous,
    directory: input.directory,
    schoolYear: input.schoolYear,
    today: input.today,
  });

  // Each view takes a request at least, so a plan larger than what is left can't complete.
  if (views.length > (yield* input.left)) {
    reading.failures.push({ read: "plan", tag: PlanTooLarge.make()._tag });

    return;
  }

  yield* Effect.forEach(
    views,
    (resource) => viewRead(reading.read, client, year, "CLASS", resource),
    { concurrency: 2, discard: true },
  );
});

/**
 * Reads the plan's views of the year `Plan.schoolYear` chooses, and returns the reads that
 * answered, as JSON, and the failed ones by kind and tag. A failed read the plan depends on ends
 * the reading, and so do more class views than `left` requests, no year to read, or a year list
 * the profile's calendar can't tell apart.
 */
const readSnapshot = Effect.fn("ImportRun.readSnapshot")(function* (input: {
  readonly client: WebUntisClient["Service"];
  /** Requests the reservation has left. */
  readonly left: Effect.Effect<number>;
  readonly profile: SchoolProfile.SchoolProfile;
  readonly previous: SchoolImport.ImportResult;
  readonly today: CivilTime.PlainDate;
}) {
  const { client, profile, previous } = input;
  const reading = reader();
  const { reads, failures, read } = reading;
  const { paths } = RecordedWebUntis;
  const years = yield* read(paths.schoolYears, client.schoolyears.list, encodeYears);

  const snapshotOf = (year: YearChoice) => ({ reads, failures, year });

  if (Option.isNone(years)) return snapshotOf(noYear);

  const chosen = Plan.schoolYear(years.value, input.today, profile.calendar);

  if (Result.isFailure(chosen)) return snapshotOf(Result.fail(chosen.failure));

  if (Option.isNone(chosen.success)) return snapshotOf(noYear);

  const { year, id: schoolYear, dates } = chosen.success.value;
  const days = { start: chosen.success.value.first, end: chosen.success.value.last };
  const start = CivilTime.format(dates.start);
  const end = CivilTime.format(dates.end);
  const first = CivilTime.format(days.start);
  const last = CivilTime.format(days.end);
  const yearRead: YearRead = { id: year.id, start, end, first, last, days };
  const done = snapshotOf(Result.succeed(Option.some(yearRead)));

  yield* read(paths.appData, client.app.getData, encodeAppData);
  yield* read(paths.timeGrid, client.timetable.getTimeGrid, encodeTimeGrid);

  const classes = yield* readDirectories(read, client, yearRead);

  // WebUntis answers for the year a request names, else for the one it calls current.
  yield* read(
    paths.exams(year.id),
    withSchoolYear(year.id)(client.exams.list({ start: first, end: last })),
    encodeExams,
  );

  if (Option.isNone(classes)) return done;

  yield* readViews({
    reading,
    client,
    left: input.left,
    profile,
    previous,
    directory: classes.value.classes.map((each) => each.class),
    schoolYear,
    year: yearRead,
    today: input.today,
  });

  return done;
});

/**
 * Reads the students' directory and the own views of the students the profile's grade levels
 * hold, for the self-check. They are stored like the snapshot's reads, but the night's rows never
 * depend on them: a failure leaves the self-check unmeasured, and so does a directory with more
 * students than `left` requests.
 */
const readStudents = Effect.fn("ImportRun.readStudents")(function* (input: {
  readonly client: WebUntisClient["Service"];
  readonly left: Effect.Effect<number>;
  readonly profile: SchoolProfile.SchoolProfile;
  readonly year: YearRead;
}) {
  const { client, year } = input;
  const { reads, failures, read } = reader();

  const directory = yield* read(
    RecordedWebUntis.paths.filter(year.id, "STUDENT"),
    withSchoolYear(year.id)(
      client.timetable.getFilter({ resourceType: "STUDENT", start: year.start, end: year.end }),
    ),
    encodeFilter,
  );

  if (Option.isNone(directory)) return { reads, failures };

  const students = Plan.students(input.profile, directory.value.students);

  if (students.length > (yield* input.left)) {
    failures.push({ read: "plan", tag: PlanTooLarge.make()._tag });

    return { reads, failures };
  }

  yield* Effect.forEach(students, (resource) => viewRead(read, client, year, "STUDENT", resource), {
    concurrency: 2,
    discard: true,
  });

  return { reads, failures };
});

/**
 * The last day of the unbroken run of days from the first one read whose lessons the result read
 * completely, stepping over weekends, which WebUntis leaves out. The day before the first when it
 * isn't one. Days between today and the first are in no school year, so they hold no lessons.
 */
export const coveredFrom = (
  result: Pick<SchoolImport.ImportResult, "covers" | "unattributed">,
  window: CivilTime.DateRange,
) => {
  let covered = CivilTime.addDays(window.start, -1);

  for (
    let day = window.start;
    CivilTime.order(day, window.end) <= 0;
    day = CivilTime.addDays(day, 1)
  ) {
    if (
      CivilTime.dayOfWeek(day) <= 5 &&
      !SchoolImport.deletes(result, "lessons", CivilTime.format(day))
    ) {
      break;
    }

    covered = day;
  }

  return covered;
};

/** The state without the lessons `drop` names, and without their links. */
const without = (
  state: SchoolImport.ImportResult,
  drop: (lesson: SchoolImport.ImportedLesson) => boolean,
): SchoolImport.ImportResult => {
  const gone = new Set(state.lessons.flatMap((lesson) => (drop(lesson) ? [lesson.id] : [])));

  return {
    ...state,
    lessons: state.lessons.filter(({ id }) => !gone.has(id)),
    links: state.links.filter(({ id }) => !gone.has(id)),
  };
};

/**
 * What a school's first publish builds on. Lessons only dark runs saw never were rows, and nothing
 * published says they are there. A course without a subject, an event or an outing, goes too
 * unless the snapshot names it, so one WebUntis withdrew meanwhile isn't written. A daytime
 * snapshot names the courses it knows but offers none, so the kept ones keep their offerings.
 */
const ownSnapshot = (known: SchoolImport.ImportResult, result: SchoolImport.ImportResult) => {
  const named = new Set<string>(result.courses.map(({ id }) => id));

  const gone = new Set<string>(
    known.courses.flatMap(({ id, subjectId }) =>
      subjectId === undefined && !named.has(id) ? [id] : [],
    ),
  );

  const kept = without(known, () => true);

  return {
    ...kept,
    courses: kept.courses.filter(({ id }) => !gone.has(id)),
    offerings: kept.offerings.filter(({ courseId }) => !gone.has(courseId)),
    links: kept.links.filter(({ id }) => !gone.has(id)),
  };
};

/**
 * What the next run builds on: the state from today on (`SchoolImport.ahead`), a lesson's text
 * only as a stock phrase, as it is published, and no diagnostics.
 */
const checkpointOf = (
  profile: SchoolProfile.SchoolProfile,
  state: SchoolImport.ImportResult,
  today: string,
): SchoolImport.ImportResult => {
  const kept = SchoolImport.ahead(state, today);
  const past = new Set(kept.exams.flatMap(({ id, date }) => (date < today ? [id] : [])));

  return {
    ...kept,
    lessons: kept.lessons.map((lesson) => Projection.withStockPhrase(profile, lesson)),
    exams: kept.exams.filter(({ id }) => !past.has(id)),
    links: kept.links.filter(({ id }) => !past.has(id)),
    diagnostics: [],
  };
};

/**
 * Drops the lessons before `before` from the school's checkpoint, which otherwise only the next
 * run trims, so a paused import keeps no older lesson there either. It moves no revision: a run
 * in flight writes a checkpoint from its own day on, which holds none of them.
 */
export const trimCheckpoint = Effect.fn("ImportRun.trimCheckpoint")(
  function* (school: School.Id, before: string) {
    const sql = yield* SqlClient.SqlClient;

    return yield* sql.withTransaction(
      Effect.gen(function* () {
        // A publish holds the row for its whole run, such as the one the sweep just waited for.
        yield* Database.waitLonger;

        const [row] = yield* sql<{ readonly previous: unknown }>`
          select previous from import_school
          where school_id = ${school} and previous is not null
          for update
        `;

        if (row === undefined) return 0;

        const previous = yield* decodePrevious(row.previous);
        const kept = without(previous, ({ date }) => date < before);
        const dropped = previous.lessons.length - kept.lessons.length;

        if (dropped === 0) return 0;

        yield* sql`
          update import_school set previous = ${yield* encodePrevious(kept)}::jsonb
          where school_id = ${school}
        `;

        return dropped;
      }),
    );
  },
  // The checkpoint is a run's own encoding, so a failure to read it back is a defect.
  Effect.orDie,
);

/**
 * Starts the school's import over, one revision up so that no run built on the old checkpoint
 * commits. It refuses while a run holds the lease, which may still publish or keep Kurswahlen, and
 * locks the row until the caller's transaction ends. Answers whether the school had an import.
 */
export const startOver = Effect.fn("ImportRun.startOver")(
  function* (school: School.Id) {
    const sql = yield* SqlClient.SqlClient;

    const [row] = yield* sql<{ readonly leaseUntil: Date | null; readonly previous: unknown }>`
      select lease_until as "leaseUntil", previous from import_school where school_id = ${school}
      for update
    `;

    if (row === undefined) return false;

    if (!Lease.passed(row.leaseUntil, yield* DateTime.now)) return yield* Lease.Busy.make();

    // Only the courses stay, so a group the next snapshot can't tell apart keeps its id. A course
    // publishes only with an offering, which the next nightly run makes afresh.
    const courses = row.previous === null ? [] : (yield* decodePrevious(row.previous)).courses;

    const previous =
      courses.length === 0 ? null : yield* encodePrevious({ ...SchoolImport.empty, courses });

    yield* sql`
      update import_school
      set revision = revision + 1, observed_at = null, previous = ${previous}::jsonb,
        pending = default, kurswahl = default, lease_until = null, lease_owner = null
      where school_id = ${school}
    `;

    return true;
  },
  // The checkpoint is a run's own encoding, so a failure to read it back is a defect.
  Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
);

/**
 * The Stand to publish, if it changes: `coveredUntil` never moves back while what a run published
 * still stands, so a daytime run can't take back days a nightly one covered, and `observedAt` moves
 * in steps.
 */
const statusOf = (
  published: Option.Option<{
    readonly observedAt: DateTime.Utc;
    readonly coveredUntil: CivilTime.PlainDate;
  }>,
  now: DateTime.Utc,
  covered: CivilTime.PlainDate,
) => {
  const observedAt = DateTime.formatIso(now);

  if (Option.isNone(published)) {
    return Option.some({ observedAt, coveredUntil: CivilTime.format(covered) });
  }

  const before = published.value;

  const coveredUntil =
    CivilTime.order(before.coveredUntil, covered) < 0 ? covered : before.coveredUntil;

  const moved = CivilTime.order(coveredUntil, before.coveredUntil) !== 0;

  const stepped = !DateTime.isLessThan(now, DateTime.addDuration(before.observedAt, statusStep));

  return moved || stepped
    ? Option.some({ observedAt, coveredUntil: CivilTime.format(coveredUntil) })
    : Option.none();
};

/**
 * Records the run's outcome once, and returns the one recorded: a publish whose commit completed
 * while its deadline interrupted it stays published.
 */
const finish = Effect.fn("ImportRun.finish")(function* (
  run: string,
  outcome: Outcome,
  sent: number,
  report: Report,
) {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{ readonly outcome: string }>`
    with finished as (
      update import_run
      set outcome = ${outcome}, ended_at = ${DateTime.toDateUtc(yield* DateTime.now)},
        sent = ${sent}, report = ${yield* encodeReport(report)}::jsonb
      where id = ${run}::uuid and outcome is null
      returning outcome
    )
    select outcome from finished
    union all
    select outcome from import_run where id = ${run}::uuid and not exists (select 1 from finished)
  `;

  return yield* decodeOutcome(row?.outcome ?? outcome);
}, Effect.orDie);

/** What the store needs of a set of reads, and what it says about them on the run's report. */
const store = Effect.fn("ImportRun.store")(function* (
  school: School.Id,
  now: DateTime.Utc,
  answered: {
    readonly reads: ReadonlyArray<SourceStore.Read>;
    readonly failures: ReadonlyArray<Failure>;
  },
  report: Ref.Ref<Report>,
) {
  const versions: Array<SourceStore.Version> = [];
  const drift = new Set<string>();
  const failures = [...answered.failures];

  for (const read of answered.reads) {
    const sanitized = SourceStore.sanitize(read);

    if (Result.isFailure(sanitized)) {
      failures.push({ read: Policy.readKind(read.path), tag: sanitized.failure._tag });
    } else {
      versions.push(...sanitized.success.versions);

      for (const path of sanitized.success.drift)
        drift.add(`${Policy.readKind(read.path)} ${path}`);
    }
  }

  const sql = yield* SqlClient.SqlClient;

  // Pruned with every write, so a version a write supersedes never outlives its 35 days.
  const [versionsStored, versionsPruned] = yield* sql.withTransaction(
    Effect.all([SourceStore.write(school, now, versions), SourceStore.prune(school, now)], {
      concurrency: 1,
    }),
  );

  yield* Ref.update(report, (current) => {
    const reads = { ...current.reads };
    const tags = { ...current.failures };

    for (const { path } of answered.reads) {
      const kind = Policy.readKind(path);

      reads[kind] = { ok: (reads[kind]?.ok ?? 0) + 1, failed: reads[kind]?.failed ?? 0 };
    }

    for (const { read, tag } of failures) {
      reads[read] = { ok: reads[read]?.ok ?? 0, failed: (reads[read]?.failed ?? 0) + 1 };
      tags[tag] = (tags[tag] ?? 0) + 1;
    }

    return {
      ...current,
      reads,
      failures: tags,
      drift: [...new Set([...current.drift, ...drift])].toSorted(),
      versionsStored: current.versionsStored + versionsStored,
      versionsPruned: current.versionsPruned + versionsPruned,
    };
  });

  return { versions, failures };
});

const decodePlainDate = Schema.decodeEffect(CivilTime.PlainDate);
const decodeKept = Schema.decodeUnknownEffect(Schema.toCodecJson(Schema.Array(SelfCheck.Kept)));
const encodeKept = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(SelfCheck.Kept)));
const encodeSelfCheck = Schema.encodeEffect(Schema.fromJsonString(SelfCheck.Result));

/**
 * The views of `students` the store holds of each school day of the term before the window, so
 * the rule on entries shown beyond their group judges with a group's earlier slots
 * (`SelfCheck.attended`). A student's view that doesn't read completely holds nothing.
 */
const readEarlier = Effect.fn("ImportRun.readEarlier")(function* (input: {
  readonly profile: SchoolProfile.SchoolProfile;
  readonly now: DateTime.Utc;
  readonly today: CivilTime.PlainDate;
  readonly year: YearRead;
  readonly terms: SchoolImport.ImportResult["terms"];
  /** The night's reads, which hold the school years and directories. */
  readonly tonight: ReadonlyArray<SourceStore.Version>;
  readonly students: ReadonlyArray<number>;
}) {
  const { profile, year } = input;
  const term = input.terms.find(({ start, end }) => start <= year.first && year.first <= end);
  const first = [year.start, term?.start ?? year.first].toSorted().at(-1) ?? year.first;
  const last = CivilTime.format(CivilTime.addDays(input.today, -1));

  if (first > last) return [];

  const pathOf = new Map(
    input.students.map((id) => [RecordedWebUntis.paths.entries(year.id, "STUDENT", id), id]),
  );

  const held = yield* SourceStore.latest(profile.id, [...pathOf.keys()], {
    start: first,
    end: last,
  });

  const { client } = yield* RecordedWebUntis.make(
    SourceStore.recordingOf([
      ...input.tonight.map((version) => ({ ...version, observedAt: input.now })),
      ...held,
    ]),
    { asOf: input.now },
  );

  const viewsOn = (day: string, ids: ReadonlySet<number>) =>
    Truth.readViews(
      client,
      [{ start: day, end: day }],
      ["STUDENT"],
      (student) => SchoolProfile.readsStudent(profile, student) && ids.has(student.student.id),
    ).pipe(Effect.map(({ views }) => [...views.values()]));

  const schoolDays = Map.groupBy(
    held.filter(({ day }) =>
      Option.exists(decodeDate(day), (date) => CivilTime.dayOfWeek(date) <= 5),
    ),
    ({ day }) => day,
  );

  // A student whose view of a day doesn't read completely holds none of it, the others do.
  return yield* Effect.forEach(
    schoolDays,
    ([day, versions]) => {
      const ids = new Set(versions.flatMap(({ path }) => pathOf.get(path) ?? []));

      return viewsOn(day, ids).pipe(
        Effect.catchTags({
          "Truth.Incomplete": () =>
            Effect.forEach(
              ids,
              (id) =>
                viewsOn(day, new Set([id])).pipe(
                  Effect.catchTags({ "Truth.Incomplete": () => Effect.succeed([]) }),
                ),
              { concurrency: 1 },
            ).pipe(Effect.map((each) => each.flat())),
        }),
        Effect.map((students) => ({ day, students })),
      );
    },
    { concurrency: 1 },
  );
});

/**
 * The nightly self-check, after the night's publish: the students' views, stored like the
 * snapshot's, against the lessons the projection publishes, recorded on the run's row with the
 * Kurswahlen kept for the next night. Whatever fails leaves it unmeasured and the run's outcome as
 * it was.
 */
const checkSelf = Effect.fn("ImportRun.checkSelf")(function* (input: {
  readonly options: Options;
  readonly lease: Lease.Claim;
  readonly run: string;
  readonly requests: Effect.Success<ReturnType<typeof dispatch>>;
  readonly report: Ref.Ref<Report>;
  readonly client: WebUntisClient["Service"];
  readonly year: YearRead;
  readonly now: DateTime.Utc;
  readonly today: CivilTime.PlainDate;
  /** The snapshot's stored versions, which hold the directories the views need. */
  readonly snapshot: ReadonlyArray<SourceStore.Version>;
  readonly projection: Projection.Projection;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { options, requests, year, now, projection } = input;
  const { profile } = options;
  const left = Effect.map(requests.sent, (sent) => options.maximum - sent);

  const read = yield* readStudents({ client: input.client, left, profile, year });
  const { versions, failures } = yield* store(profile.id, now, read, input.report);
  const account = yield* requests.account;

  const unmeasured = (reason: string) =>
    Effect.succeed({
      result: SelfCheck.Result.cases.NotMeasured.make({ reason }),
      kept: Option.none<ReadonlyArray<SelfCheck.Kept>>(),
    });

  const reason = Option.isSome(account)
    ? Option.some(account.value)
    : Arr.head(failures).pipe(Option.map(({ tag }) => tag));

  const checked = Option.isSome(reason)
    ? yield* unmeasured(reason.value)
    : yield* Effect.gen(function* () {
        const kept = yield* decodeKept(input.lease.kurswahl);
        const tonight = [...input.snapshot, ...versions];

        const { client } = yield* RecordedWebUntis.make(
          SourceStore.recordingOf(tonight.map((version) => ({ ...version, observedAt: now }))),
          { asOf: now },
        );

        const { views } = yield* Truth.readViews(
          client,
          [{ start: year.first, end: year.last }],
          ["STUDENT"],
          (student) => SchoolProfile.readsStudent(profile, student),
        );

        const earlier = yield* readEarlier({
          profile,
          now,
          today: input.today,
          year,
          terms: projection.state.terms,
          tonight,
          students: [...views.values()].map(({ id }) => id),
        });

        const published = new Set(
          Object.values(projection.data.lessons).flatMap((rows) => Object.keys(rows)),
        );

        const last = yield* decodePlainDate(year.last);

        const scored = SelfCheck.score({
          students: [...views.values()],
          lessons: Metrics.lessonsOf({
            lessons: projection.state.lessons.filter(({ id }) => published.has(id)),
            links: projection.state.links,
          }),
          terms: projection.state.terms,
          offered: projection.state,
          classify: profile.classify,
          days: { start: input.today, end: last },
          earlier,
          kept,
        });

        return {
          result: SelfCheck.Result.cases.Measured.make(scored.measured),
          kept: Option.some(scored.kept),
        };
      }).pipe(
        Effect.catchCause((cause) =>
          cause.pipe(
            Cause.findErrorOption,
            Option.match({
              onNone: () => "Defect",
              onSome: tagOf,
            }),
            unmeasured,
          ),
        ),
      );

  const selfCheck = yield* encodeSelfCheck(checked.result);
  const reportJson = yield* encodeReport(yield* Ref.get(input.report));
  const sent = yield* requests.sent;

  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
        update import_run
        set self_check = ${selfCheck}::jsonb, sent = ${sent}, report = ${reportJson}::jsonb
        where id = ${input.run}::uuid
      `;

      if (Option.isSome(checked.kept)) {
        yield* sql`
          update import_school set kurswahl = ${yield* encodeKept(checked.kept.value)}::jsonb
          where school_id = ${profile.id} and lease_owner = ${input.lease.owner}::uuid
        `;
      }
    }),
  );

  if (checked.result._tag === "Measured") {
    for (const measure of SelfCheck.measures(checked.result, profile.thresholds)) {
      if (!measure.clears) {
        yield* Effect.logWarning("The self-check is below its threshold").pipe(
          Effect.annotateLogs({
            measure: measure.label,
            value: measure.value,
            threshold: measure.threshold,
          }),
        );
      }
    }
  } else {
    yield* Effect.logWarning("The self-check measured nothing").pipe(
      Effect.annotateLogs({ reason: checked.result.reason }),
    );
  }
});

/**
 * A night's self-check that the deadline or a defect cut off after the publish says so, the row
 * counts the requests the night sent, and its report what the steps after the publish did. A
 * self-check that finished keeps its result.
 */
const unfinished = Effect.fn("ImportRun.unfinished")(function* (
  run: string,
  reason: string,
  sent: number,
  report: Report,
) {
  const sql = yield* SqlClient.SqlClient;
  const selfCheck = yield* encodeSelfCheck(SelfCheck.Result.cases.NotMeasured.make({ reason }));

  yield* sql`
    update import_run
    set self_check = coalesce(self_check, ${selfCheck}::jsonb), sent = greatest(sent, ${sent}),
      report = ${yield* encodeReport(report)}::jsonb
    where id = ${run}::uuid
  `;
}, Effect.orDie);

/** Both publishes' rows, by table. */
const addRows = (a: Report["rows"], b: Report["rows"]): Report["rows"] =>
  Object.fromEntries(
    [...new Set([...Object.keys(a), ...Object.keys(b)])].map((table) => [
      table,
      {
        written: (a[table]?.written ?? 0) + (b[table]?.written ?? 0),
        removed: (a[table]?.removed ?? 0) + (b[table]?.removed ?? 0),
      },
    ]),
  );

/**
 * What a past year's import keeps (past-terms.md, section 1): the year, its terms and classes, and
 * the courses with a subject it offered, with their offerings and any subject `state` lacks. Its
 * lessons are past the 28 days a device keeps, and no student sees its exams or week labels.
 */
const pastStructure = (
  state: SchoolImport.ImportResult,
  result: SchoolImport.ImportResult,
  year: SchoolYear.Id,
): SchoolImport.ImportResult => {
  const withSubject = new Set<string>(
    result.courses.flatMap(({ id, subjectId }) => (subjectId === undefined ? [] : [id])),
  );

  const offerings = result.offerings.filter(({ courseId }) => withSubject.has(courseId));
  const offered = new Set<string>(offerings.map(({ courseId }) => courseId));
  const courses = result.courses.filter(({ id }) => offered.has(id));
  const known = new Set<string>(state.subjects.map(({ id }) => id));
  const named = new Set<string>(courses.flatMap(({ subjectId }) => subjectId ?? []));

  return {
    ...SchoolImport.empty,
    schoolYears: result.schoolYears,
    terms: result.terms,
    subjects: result.subjects.filter(({ id }) => named.has(id) && !known.has(id)),
    classes: result.classes,
    courses,
    offerings,
    unlisted: state.unlisted,
    pastRead: [year],
  };
};

/**
 * After the night's publish and self-check, reads a past year's directories and class views over
 * the same connection (`Plan.pastYear`), and publishes its structure with a lease-fenced checkpoint
 * write of its own. A failed read leaves the year for the next night; the publish stands.
 */
const readPastYear = Effect.fn("ImportRun.readPastYear")(function* (input: {
  readonly options: Options;
  readonly lease: Lease.Claim;
  readonly requests: Effect.Success<ReturnType<typeof dispatch>>;
  readonly report: Ref.Ref<Report>;
  readonly client: WebUntisClient["Service"];
  readonly now: DateTime.Utc;
  readonly today: CivilTime.PlainDate;
  /** The night's stored versions, which hold the year list. */
  readonly snapshot: ReadonlyArray<SourceStore.Version>;
  /** The checkpoint the night's publish wrote, and what it left pending. */
  readonly state: SchoolImport.ImportResult;
  readonly pending: ReadonlyArray<Projection.Candidate>;
}) {
  const sql = yield* SqlClient.SqlClient;
  const { options, requests, now, state } = input;
  const { profile } = options;

  const recordingOf = (versions: ReadonlyArray<SourceStore.Version>) =>
    RecordedWebUntis.make(
      SourceStore.recordingOf(versions.map((version) => ({ ...version, observedAt: now }))),
      { asOf: now },
    );

  const years = yield* (yield* recordingOf(input.snapshot)).client.schoolyears.list;
  const past = Plan.pastYear(years, input.today, profile.calendar, state);

  if (Option.isNone(past)) return;

  const { year, id: schoolYear, dates, first, last } = past.value;

  const yearRead: YearRead = {
    id: year.id,
    start: CivilTime.format(dates.start),
    end: CivilTime.format(dates.end),
    first: CivilTime.format(first),
    last: CivilTime.format(last),
    days: { start: first, end: last },
  };

  const reading = reader();
  const classes = yield* readDirectories(reading.read, input.client, yearRead);

  if (Option.isSome(classes)) {
    yield* readViews({
      reading,
      client: input.client,
      left: Effect.map(requests.sent, (sent) => options.maximum - sent),
      profile,
      previous: state,
      directory: classes.value.classes.map((each) => each.class),
      schoolYear,
      year: yearRead,
      today: first,
    });
  }

  const { versions, failures } = yield* store(profile.id, now, reading, input.report);

  if (Option.isSome(yield* requests.account) || failures.length > 0) return;

  const recorded = yield* recordingOf([...input.snapshot, ...versions]);

  // The import reads the year as on the window's first day, so it plans the views read above. Over
  // reads that all answered it fails the same way every night, such as for a year without upper
  // school classes, so the year counts as read with nothing in it.
  const result = yield* SchoolImport.Service.use((service) =>
    service.run({ profile, now, today: first, previous: Option.some(state), nightly: true }),
  ).pipe(
    Effect.provide(
      NaiveImport.layer.pipe(Layer.provide(Layer.succeed(WebUntisClient)(recorded.client))),
    ),
    Effect.catchTags({
      "SchoolImport.ImportFailed": () =>
        Effect.as(
          Effect.logWarning(
            "A past school year's import failed over complete reads; it counts as read",
          ),
          SchoolImport.empty,
        ),
    }),
  );

  const projection = Projection.project({
    profile,
    previous: state,
    result: pastStructure(state, result, schoolYear),
    pending: input.pending,
    today: input.today,
  });

  const nextJson = yield* encodePrevious(
    checkpointOf(profile, projection.state, CivilTime.format(input.today)),
  );

  const pendingJson = yield* encodePending(projection.pending);

  yield* sql.withTransaction(
    Effect.gen(function* () {
      // The night's publish moved the revision by one, and nothing else may have since.
      const [moved] = yield* sql`
        update import_school
        set revision = revision + 1, previous = ${nextJson}::jsonb, pending = ${pendingJson}::jsonb
        where school_id = ${profile.id} and revision = ${input.lease.revision + 1}
          and lease_owner = ${input.lease.owner}::uuid
          and lease_until > ${DateTime.toDateUtc(yield* DateTime.now)}
        returning 1
      `;

      if (moved === undefined) return yield* Superseded.make();

      if (profile.publish) {
        const rows = yield* Schools.publish(projection.data, projection.removals);

        yield* Ref.update(input.report, (current) => ({
          ...current,
          rows: addRows(current.rows, rows),
        }));
      }
    }),
  );
}, Effect.scoped);

/** The run after it holds the lease and its requests. */
const leased = Effect.fn("ImportRun.leased")(function* (
  options: Options,
  lease: Lease.Claim,
  run: string,
  requests: Effect.Success<ReturnType<typeof dispatch>>,
  report: Ref.Ref<Report>,
) {
  const sql = yield* SqlClient.SqlClient;
  const { profile } = options;
  const school = profile.id;

  const previous = Option.isNone(Option.fromNullishOr(lease.previous))
    ? Option.none<SchoolImport.ImportResult>()
    : Option.some(yield* decodePrevious(lease.previous));

  const pending = yield* decodePending(lease.pending);
  const now = yield* DateTime.now;
  const date = School.today(profile.school, DateTime.toEpochMillis(now));
  const today = CivilTime.format(date);

  // Lessons before today never change, so neither the import nor the publish sees them.
  const known = SchoolImport.ahead(
    Option.getOrElse(previous, () => SchoolImport.empty),
    today,
  );

  // A lease that passed meanwhile, also during the wait for the reservation, opens no connection.
  if (!DateTime.isLessThan(yield* DateTime.now, lease.until)) return "TimedOut" as const;

  const left = Effect.map(requests.sent, (sent) => options.maximum - sent);

  // One connection for the whole run: the self-check reads after the publish, without a second login.
  const connected = yield* options.source(requests.gate).pipe(Layer.build, Effect.result);

  const client = Result.match(connected, {
    onSuccess: (context) => Option.some(Context.get(context, WebUntisClient)),
    onFailure: () => Option.none<WebUntisClient["Service"]>(),
  });

  const snapshot = Result.isSuccess(connected)
    ? yield* readSnapshot({
        client: Context.get(connected.success, WebUntisClient),
        left,
        profile,
        previous: known,
        today: date,
      })
    : {
        reads: [],
        failures: [{ read: "connect", tag: tagOf(connected.failure) }],
        year: noYear,
      };

  if (snapshot.failures.some(({ tag }) => tag === "InvalidCredentials")) yield* requests.refuse;

  // Reads that answered are stored even when another failed: the store is a log.
  const { versions, failures } = yield* store(school, now, snapshot, report);

  // A lost session ends the run whatever a view already in flight returned.
  const account = yield* requests.account;

  if (Option.isSome(account)) return account.value;

  if (failures.length > 0) return "Incomplete" as const;

  if (Result.isFailure(snapshot.year)) return yield* snapshot.year.failure;

  if (Option.isNone(snapshot.year.success)) return "BetweenYears" as const;

  const year = snapshot.year.success.value;

  // The import reads the stored form of the snapshot, so it can't need what the store drops.
  const recorded = yield* RecordedWebUntis.make(
    SourceStore.recordingOf(versions.map((version) => ({ ...version, observedAt: now }))),
    { asOf: now },
  );

  const result = yield* SchoolImport.Service.use((service) =>
    service.run({
      profile,
      now,
      today: date,
      previous: Option.map(previous, () => known),
      nightly: options.nightly,
    }),
  ).pipe(
    Effect.provide(
      NaiveImport.layer.pipe(Layer.provide(Layer.succeed(WebUntisClient)(recorded.client))),
    ),
  );

  // A school's first publish shows its own snapshot (`ownSnapshot`). It writes a Stand, so later
  // ones see it.
  const first = profile.publish && Option.isNone(yield* Schools.importStatus(school));

  const projection = Projection.project({
    profile,
    previous: first ? ownSnapshot(known, result) : known,
    result,
    pending,
    today: date,
  });

  const next = checkpointOf(profile, projection.state, today);
  const log = yield* recorded.log;

  yield* Ref.update(report, (current) => ({
    ...current,
    pending: projection.pending.length,
    unattributed: result.unattributed.length,
    rejected: projection.rejected.length,
    unplanned: [...log.notCaptured, ...log.outOfRange],
  }));

  const nextJson = yield* encodePrevious(next);
  const pendingJson = yield* encodePending(projection.pending);
  const outcome: Outcome = profile.publish ? "Published" : "Dark";

  const settled = yield* sql.withTransaction(
    Effect.gen(function* () {
      // The checkpoint's row stays locked until the commit, so no other run's lands in between.
      const [moved] = yield* sql`
        update import_school
        set revision = revision + 1, observed_at = ${DateTime.toDateUtc(now)},
          previous = ${nextJson}::jsonb, pending = ${pendingJson}::jsonb
        where school_id = ${school} and revision = ${lease.revision}
          and lease_owner = ${lease.owner}::uuid
          and lease_until > ${DateTime.toDateUtc(yield* DateTime.now)}
        returning 1
      `;

      if (moved === undefined) return yield* Superseded.make();

      if (profile.publish) {
        const status = statusOf(
          yield* Schools.importStatus(school),
          now,
          coveredFrom(result, year.days),
        );

        const data = Option.isSome(status)
          ? { ...projection.data, importStatus: status.value }
          : projection.data;

        const rows = yield* Schools.publish(data, projection.removals);

        yield* Ref.update(report, (current) => ({ ...current, rows }));
      }

      return yield* finish(run, outcome, yield* requests.sent, yield* Ref.get(report));
    }),
  );

  if (options.nightly && Option.isSome(client)) {
    yield* checkSelf({
      options,
      lease,
      run,
      requests,
      report,
      client: client.value,
      year,
      now,
      today: date,
      snapshot: versions,
      projection,
    });

    yield* readPastYear({
      options,
      lease,
      requests,
      report,
      client: client.value,
      now,
      today: date,
      snapshot: versions,
      state: next,
      pending: projection.pending,
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("The read of a past school year failed").pipe(
          Effect.annotateLogs({
            reason: Option.match(Cause.findErrorOption(cause), {
              onNone: () => "Defect",
              onSome: tagOf,
            }),
          }),
        ),
      ),
    );
  }

  return settled;
}, Effect.scoped);

/**
 * Runs one import of the school: lease, reservation, snapshot, store, import, publish. It always
 * succeeds with its outcome, and records it on its run's row once it has one.
 */
export const run = Effect.fn("ImportRun.run")(function* (options: Options) {
  const school = options.profile.id;
  const claimed = yield* Effect.result(Lease.claim(school));

  if (Result.isFailure(claimed)) {
    const outcome: Outcome = claimed.failure._tag === "Lease.Busy" ? "Busy" : "Paused";

    return { outcome, run: Option.none(), report: emptyReport } satisfies Ran;
  }

  const lease = claimed.success;

  return yield* Effect.gen(function* () {
    const startedAt = yield* DateTime.now;

    // A wait here can outlast the lease, and then the run reads nothing.
    const reservation = yield* reserve({
      school,
      date: School.today(options.profile.school, DateTime.toEpochMillis(startedAt)),
      nightly: options.nightly,
      maximum: options.maximum,
      startedAt,
    });

    if (!reservation.fits) {
      return {
        outcome: "OverBudget",
        run: Option.some(reservation.id),
        report: emptyReport,
      } satisfies Ran;
    }

    // The reservation counts against the school's date, so its requests end with that date.
    const requests = yield* dispatch(
      options.maximum,
      sendsUntil(options.profile.school, startedAt, lease.until),
    );

    const report = yield* Ref.make(emptyReport);

    const exit = yield* Effect.exit(
      leased(options, lease, reservation.id, requests, report).pipe(
        Effect.timeoutOrElse({
          duration: Duration.max(
            DateTime.distance(yield* DateTime.now, lease.until),
            Duration.zero,
          ),
          orElse: () => Effect.succeed("TimedOut" as const),
        }),
      ),
    );

    const error = Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();
    const superseded = Option.exists(error, Schema.is(Superseded));

    // A refused password or a lost session stands even when the deadline or a failure came later.
    const outcome: Outcome = Option.getOrElse(yield* requests.account, () =>
      Exit.isSuccess(exit) ? exit.value : superseded ? "Superseded" : "Failed",
    );

    const final = yield* Ref.get(report);

    const recorded =
      Exit.isFailure(exit) && !superseded
        ? { ...final, failure: Option.match(error, { onNone: () => "Defect", onSome: tagOf }) }
        : final;

    // A run that published wrote its row in the same transaction, and that outcome stands.
    const settled = yield* finish(reservation.id, outcome, yield* requests.sent, recorded);

    if (options.nightly && (settled === "Dark" || settled === "Published")) {
      yield* unfinished(
        reservation.id,
        outcome === settled ? "Unfinished" : outcome,
        yield* requests.sent,
        outcome === "SessionLost" ? { ...recorded, sessionLost: true } : recorded,
      );
    }

    return { outcome: settled, run: Option.some(reservation.id), report: recorded } satisfies Ran;
  }).pipe(Effect.ensuring(Lease.release(school, lease.owner)));
});
