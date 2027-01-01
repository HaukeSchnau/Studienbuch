/**
 * `console import`: the import's state, the pause a live test or a capture takes around its login
 * (AGENTS.md rule 2), and the store's export into the corpus. `pause` returns once no run reads
 * WebUntis, and no run starts until the same owner resumes. The console never connects to WebUntis.
 */
import { CivilTime, School } from "@stu/core";
import * as Arr from "effect/Array";
import * as CliError from "effect/cli/CliError";
import * as Command from "effect/cli/Command";
import * as Flag from "effect/cli/Flag";
import * as Console from "effect/Console";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import { Export } from "./corpus/Export.ts";
import { ImportJob } from "./ImportJob.ts";
import { ImportRun } from "./ImportRun.ts";
import { Lease } from "./Lease.ts";
import { SelfCheck } from "./SelfCheck.ts";
import { WrittenBeside } from "./WrittenBeside.ts";

export * as ImportCommand from "./ImportCommand.ts";

const { profile } = ImportJob.school;

/** The pause belongs to someone else, or to no one. The CLI prints its message alone. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "ImportCommand.Refused",
  { message: Schema.String },
) {
  override get [CliError.userMessage]() {
    return this.message;
  }
}

const iso = (date: Date | null) =>
  date === null ? "never" : DateTime.formatIso(DateTime.fromDateUnsafe(date));

const decodeSelfCheck = Schema.decodeUnknownEffect(Schema.toCodecJson(SelfCheck.Result));

/** The last self-check's headline numbers and course identity, each against its threshold. */
const selfCheckLines = (startedAt: string, result: SelfCheck.Result) => {
  if (result._tag === "NotMeasured") {
    return [`self-check  of the run at ${startedAt} measured nothing: ${result.reason}`];
  }

  const measures = SelfCheck.measures(result, profile.thresholds);
  const width = Math.max(...measures.map(({ label }) => label.length));
  const { courseIdentity: identity, earlier } = result;

  const evidence =
    earlier === undefined
      ? ""
      : `, ${earlier.days} earlier days of ${earlier.students} students judge entries shown beyond their group`;

  return [
    `self-check  of the run at ${startedAt}: ${result.students} students, ${result.chosen} Kurswahlen taken, ${result.hiddenDays} days hidden${evidence}; thresholds gate nothing`,
    ...measures.map(
      ({ label, value, threshold, clears }) =>
        `  ${label.padEnd(width)}  ${value}, ${threshold}${clears ? "" : ", below"}`,
    ),
    `  course identity: ${identity.split} of ${identity.realCourses} real courses split, ${identity.merged} of our ${identity.ourCourses} merge real ones`,
  ];
};

const Written = Schema.Struct({
  otherTexts: Schema.Int,
  writtenBeside: WrittenBeside.Counts,
  supervisedExams: Schema.optional(Schema.Int),
});

const decodeWritten = Schema.decodeUnknownEffect(Written);

/** How much the school writes beside its lessons that no row shows, by WebUntis's text field. */
const writtenLines = (
  startedAt: string,
  { otherTexts, writtenBeside: { rows, classWeeks, fields } }: typeof Written.Type,
) => {
  const width = Math.max(...Object.keys(fields).map(({ length }) => length));

  return [
    `written     in the run at ${startedAt}: ${rows.changed} changed rows, ${rows.planned} planned, ${classWeeks} whole class weeks; ${otherTexts} lessons marked`,
    ...Object.entries(fields).map(
      ([field, { changed, planned, fullWeeks }]) =>
        `  ${field.padEnd(width)}  beside ${changed} changed rows, ${planned} planned, every row in ${fullWeeks} class weeks`,
    ),
  ];
};

/**
 * The courses students take this Halbjahr, in counts: those with no lesson from `today` on, which a
 * student sees as a subject that is gone, and those that show several groups' lessons because the
 * import can't tell which group a student is in (`CourseFiling`), with the notebooks that chose them.
 * A notebook without this Halbjahr's Kurswahl counts with its last one, whose ended courses are gone.
 */
export const chosenCourses = Effect.fn("ImportCommand.chosenCourses")(function* (
  school: School.Id,
  today: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const [counts] = yield* sql<{
    readonly chosen: number;
    readonly empty: number;
    readonly emptyIn: number;
    readonly shared: number;
    readonly sharedIn: number;
  }>`
    with held as (
      select r.space_id, r.tbl, r.id, r.data from sync_row r join space s on s.id = r.space_id
      where (s.id = ${school} or s.parent_id = ${school}) and r.data is not null
    ), term as (
      select id, data->>'schoolYearId' as year from held where tbl = 'Term'
        and ${today} between data->'dates'->>'start' and data->'dates'->>'end'
    ), taken as (
      select distinct on (e.space_id) e.space_id as notebook, e.data->'courseIds' as courses
      from held e
      join held t on t.tbl = 'Term' and t.id = e.data->>'termId'
        and t.data->>'schoolYearId' in (select year from term)
        and t.data->'dates'->>'start' <= ${today}
      where e.tbl = 'Enrollment'
      order by e.space_id, t.data->'dates'->>'start' desc
    ), chosen as (
      select t.notebook, c.id as course from taken t
      cross join lateral jsonb_array_elements_text(t.courses) as named(id)
      join held c on c.tbl = 'Course' and c.id = named.id and c.data ? 'subjectId'
    ), empty as (
      select * from chosen where course not in (
        select data->>'courseId' from held where tbl = 'Lesson' and data->>'date' >= ${today}
      )
    ), shared as (
      select * from chosen where course in (
        select also.id from import_school i
        cross join lateral jsonb_array_elements(i.previous->'filings') as filing(row)
        cross join lateral jsonb_array_elements_text(filing.row->'also') as also(id)
        where i.school_id = ${school} and filing.row->>'termId' in (select id from term)
      )
    )
    select (select count(distinct course) from chosen)::int as chosen,
      (select count(distinct course) from empty)::int as empty,
      (select count(distinct notebook) from empty)::int as "emptyIn",
      (select count(distinct course) from shared)::int as shared,
      (select count(distinct notebook) from shared)::int as "sharedIn"
  `;

  return counts ?? { chosen: 0, empty: 0, emptyIn: 0, shared: 0, sharedIn: 0 };
});

/**
 * How many courses of Jahrgang 11 to 13 have no exam, one, two and so on to five or more in the Halbjahr that
 * holds `today`. A course that writes none, or many, is worth a look: nothing else says that the class
 * timetables lack an exam or mark one too many.
 */
export const examsByCourse = Effect.fn("ImportCommand.examsByCourse")(function* (
  school: School.Id,
  today: string,
) {
  const sql = yield* SqlClient.SqlClient;

  const rows = yield* sql<{ readonly exams: number; readonly courses: number }>`
    with held as (
      select r.tbl, r.id, r.data from sync_row r join space s on s.id = r.space_id
      where (s.id = ${school} or s.parent_id = ${school}) and r.data is not null
    ), term as (
      select id, data->'dates'->>'start' as first, data->'dates'->>'end' as last from held
      where tbl = 'Term' and ${today} between data->'dates'->>'start' and data->'dates'->>'end'
    ), counted as (
      select c.id, (
        select count(*) from held e where e.tbl = 'Exam' and e.data->>'courseId' = c.id
          and e.data->>'date' between term.first and term.last
      ) as exams
      from term
      join held o on o.tbl = 'CourseOffering' and o.data->>'termId' = term.id
        and exists (
          select 1 from jsonb_array_elements_text(o.data->'gradeLevels') as level(of)
          where level.of::int between 11 and 13
        )
      join held c on c.tbl = 'Course' and c.id = o.data->>'courseId' and c.data ? 'subjectId'
    )
    select least(exams, 5)::int as exams, count(*)::int as courses from counted group by 1
  `;

  return Arr.makeBy(6, (exams) => rows.find((row) => row.exams === exams)?.courses ?? 0);
});

/**
 * What `import status` prints: where the job runs, the pause and lease, the last retention sweep,
 * the chosen courses, the exams, today's budget, the last self-check, what the school writes beside its lessons
 * and the last runs.
 */
export const status = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const now = yield* DateTime.now;
  const registration = yield* ImportJob.registration;
  const today = CivilTime.format(School.today(profile.school, DateTime.toEpochMillis(now)));

  const [state] = yield* sql<{
    readonly pausedBy: string | null;
    readonly pausedAt: Date | null;
    readonly leaseUntil: Date | null;
    readonly revision: number;
    readonly observedAt: Date | null;
  }>`
    select paused_by as "pausedBy", paused_at as "pausedAt", lease_until as "leaseUntil",
      revision, observed_at as "observedAt"
    from import_school where school_id = ${profile.id}
  `;

  const [budget] = yield* sql<{ readonly reserved: number; readonly runs: number }>`
    select coalesce(sum(reserved), 0)::int as reserved, count(*)::int as runs
    from import_run where school_id = ${profile.id} and date = ${today}::date
  `;

  const runs = yield* sql<{
    readonly startedAt: Date;
    readonly nightly: boolean;
    readonly outcome: string | null;
    readonly sent: number;
    readonly reserved: number;
  }>`
    select started_at as "startedAt", nightly, outcome, sent, reserved
    from import_run where school_id = ${profile.id}
    order by started_at desc limit 5
  `;

  const [checked] = yield* sql<{ readonly startedAt: Date; readonly selfCheck: unknown }>`
    select started_at as "startedAt", self_check as "selfCheck"
    from import_run where school_id = ${profile.id} and self_check is not null
    order by started_at desc limit 1
  `;

  const [counted] = yield* sql<{ readonly startedAt: Date; readonly report: unknown }>`
    select started_at as "startedAt", report
    from import_run where school_id = ${profile.id} and report ? 'writtenBeside'
    order by started_at desc limit 1
  `;

  const [swept] = yield* sql<{
    readonly sweptAt: Date;
    readonly lessons: number | null;
    readonly checkpoint: number | null;
    readonly versions: number | null;
    readonly failure: string | null;
  }>`
    select swept_at as "sweptAt", lessons, checkpoint, versions, failure
    from retention_sweep where school_id = ${profile.id}
  `;

  const courses = yield* chosenCourses(profile.id, today);
  const exams = yield* examsByCourse(profile.id, today);

  const sweptLine =
    swept === undefined
      ? "swept       not yet"
      : swept.failure === null
        ? `swept       ${iso(swept.sweptAt)}: ${swept.lessons} lessons, ${swept.checkpoint} from the checkpoint, ${swept.versions} raw reads`
        : `swept       ${iso(swept.sweptAt)} failed: ${swept.failure}`;

  const selfCheck =
    profile.studentViewLevels.length === 0
      ? ["self-check  off: the profile reads no student's view"]
      : checked === undefined
        ? ["self-check  none yet"]
        : selfCheckLines(iso(checked.startedAt), yield* decodeSelfCheck(checked.selfCheck));

  const report = counted === undefined ? undefined : yield* decodeWritten(counted.report);

  const written =
    counted === undefined || report === undefined
      ? ["written     not counted yet"]
      : writtenLines(iso(counted.startedAt), report);

  const examSource = profile.readsExams
    ? "WebUntis's list"
    : `the class timetables, without ${report?.supervisedExams ?? 0} under the name of nobody who teaches the course`;

  const exported = yield* latestExport;

  const leased =
    state?.leaseUntil !== undefined &&
    state.leaseUntil !== null &&
    DateTime.isLessThan(now, DateTime.fromDateUnsafe(state.leaseUntil));

  const lines = [
    `school      ${profile.id}`,
    `job         ${ImportJob.describe(registration)}`,
    `publish     ${profile.publish ? "on" : "off: runs keep their checkpoint and write no row"}`,
    `paused      ${
      state?.pausedBy === null || state === undefined
        ? "no"
        : `by ${state.pausedBy} since ${iso(state.pausedAt)}`
    }`,
    `reading     ${leased ? `a run holds the lease until ${iso(state?.leaseUntil ?? null)}` : "no"}`,
    `checkpoint  revision ${state?.revision ?? 0}, snapshot of ${iso(state?.observedAt ?? null)}`,
    sweptLine,
    `courses     ${courses.chosen} chosen this Halbjahr: ${courses.empty} with no lesson ahead, in ${courses.emptyIn} notebooks; ${courses.shared} showing several groups, in ${courses.sharedIn} notebooks`,
    `today       ${today}: ${budget?.reserved ?? 0} of ${ImportRun.dailyCap} requests reserved by ${budget?.runs ?? 0} runs`,
    `exams       from ${examSource}; this Halbjahr in courses of 11 to 13: ${exams.map((courses, count) => `${courses} with ${count === 5 ? "5 or more" : count}`).join(", ")}`,
    ...selfCheck,
    ...written,
    ...(runs.length === 0
      ? ["last runs   none"]
      : [
          "last runs",
          ...runs.map(
            (run) =>
              `  ${iso(run.startedAt)} ${run.nightly ? "nightly" : "daytime"} ${run.outcome ?? "running or died"}, ${run.sent} of ${run.reserved} requests`,
          ),
        ]),
    ...lastExport(exported),
  ];

  return lines;
});

const decodeExport = Schema.decodeUnknownOption(Schema.Union([Export.Pushed, Export.Failure]));

/** The school's newest export row, which `import status` shows. */
const latestExport = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const [row] = yield* sql<{
    readonly startedAt: Date;
    readonly outcome: string | null;
    readonly report: unknown;
  }>`
    select started_at as "startedAt", outcome, report from import_export
    where school_id = ${profile.id} order by started_at desc limit 1
  `;

  return row;
});

/** What an export pushed: the archive, its size, hash and commit, its counts and its checks. */
const pushedLines = (pushed: Export.Pushed) => {
  const days = pushed.counts.ranges.map(({ start, end }) => `${start} to ${end}`).join(", ");

  return [
    `  ${pushed.archive}, ${Math.ceil(pushed.bytes / 1024)} KiB, SHA-256 ${pushed.sha256}`,
    `  commit ${pushed.commit ?? "none"}, observations after ${pushed.since} up to ${pushed.until}`,
    `  ${pushed.counts.reads} reads, ${pushed.counts.versions} versions, days ${days || "none"}`,
    `  policy ${pushed.policy}, ${pushed.key} key, ${pushed.counts.vocabulary} words and ${pushed.counts.phrases} phrases kept`,
    `  checks passed: ${pushed.checks.join(", ")}`,
  ];
};

/** The last export, which `import status` shows: what it pushed, or why it pushed nothing. */
const lastExport = (
  row:
    | { readonly startedAt: Date; readonly outcome: string | null; readonly report: unknown }
    | undefined,
) => {
  if (row === undefined) return ["last export none"];

  const at = iso(row.startedAt);
  const report = decodeExport(row.report);

  if (row.outcome === null) return [`last export ${at} running or died`];

  if (Option.isSome(report) && "sha256" in report.value) {
    return [`last export ${at} pushed`, ...pushedLines(report.value)];
  }

  return failedLines(
    `last export ${at}`,
    Option.isSome(report) && "failure" in report.value ? report.value : { failure: row.outcome },
  );
};

/** Why an export pushed nothing, after `heading`, and where and what its checks found. */
const failedLines = (heading: string, failure: Export.Failure) => {
  if (failure.failure === "Export.Forgotten") {
    return [
      `${heading} pushed nothing: it ran too late, and the source store may have pruned what its week showed at its start`,
    ];
  }

  if (failure.failure === "Export.Signed") {
    return [
      `${heading} refused: the school's AVV is signed, and corpus exports end at the signature (D112)`,
    ];
  }

  if (failure.failure === "Gitea.CommitUnconfirmed") {
    return [
      `${heading} unconfirmed: Gitea didn't confirm the commit, so the corpus repository may hold it`,
    ];
  }

  const problems = failure.problems === undefined ? "" : `, ${failure.problems} problems`;

  return [
    `${heading} pushed nothing: ${failure.failure}${problems}`,
    ...(failure.found ?? []).map(
      ({ read, path, problem, count }) =>
        `  ${read}${path === "" ? "" : ` ${path}`}: ${problem} (${count}×)`,
    ),
  ];
};

const by = Flag.String("by").pipe(
  Flag.withDescription("Who pauses, such as a live test's ref. Only they resume."),
);

export const command = Command.make("import").pipe(
  Command.withDescription(
    "The WebUntis import: its state, its pause around a live login, and its export into the corpus",
  ),
  Command.withSubcommands([
    Command.make("status", {}, () =>
      Effect.flatMap(status, (lines) => Console.log(lines.join("\n"))),
    ).pipe(Command.withDescription("Where the job runs, its pause, today's budget, the last runs")),
    Command.make("pause", { by }, (flags) =>
      Lease.pause(profile.id, flags.by).pipe(
        Effect.andThen(
          Console.log(
            `Paused by ${flags.by}. No run reads WebUntis now, and none starts until \`import resume --by ${flags.by}\`.`,
          ),
        ),
        Effect.catchTags({
          "Lease.PausedByOther": ({ by: holder }) =>
            Refused.make({ message: `${holder} holds the pause; only they resume it` }),
          "Lease.NotPausedBy": () =>
            Refused.make({ message: `${flags.by}'s pause was resumed while it waited` }),
        }),
      ),
    ).pipe(
      Command.withDescription(
        "Pauses the import and waits until no run reads, at most five minutes. Take it before any live login",
      ),
    ),
    Command.make("export", {}, () =>
      Effect.gen(function* () {
        const token = yield* Export.pushToken;

        if (Option.isNone(token)) {
          return yield* Refused.make({
            message: "CORPUS_PUSH_TOKEN is unset, so this server doesn't export",
          });
        }

        const pushed = yield* Export.run({
          profile,
          until: yield* DateTime.now,
        }).pipe(
          Effect.provide(ImportJob.corpusRepository(token.value)),
          // The failure reaches the log as its tag alone, so say here what the checks found.
          Effect.tapCause((cause) =>
            Console.log(failedLines("The export", Export.failureOf(cause)).join("\n")),
          ),
        );

        yield* Console.log(["Pushed", ...pushedLines(pushed)].join("\n"));
      }),
    ).pipe(
      Command.withDescription(
        `Exports the store's last ${Export.days} days into the corpus repository now, as the weekly job does`,
      ),
    ),
    Command.make("resume", { by }, (flags) =>
      Lease.resume(profile.id, flags.by).pipe(
        Effect.andThen(Console.log(`Resumed: ${flags.by}'s pause is over.`)),
        Effect.catchTags({
          "Lease.NotPausedBy": () =>
            Refused.make({ message: `${flags.by} holds no pause, so nothing was resumed` }),
        }),
      ),
    ).pipe(
      Command.withDescription(
        `Ends your own pause. The job's own pause, after a refused password or lost sessions, is \`--by ${ImportJob.pausedBy}\``,
      ),
    ),
  ]),
);
