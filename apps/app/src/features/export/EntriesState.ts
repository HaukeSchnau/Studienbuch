import { Course, Lesson, Notebook, Subject, Teacher } from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { DeviceDatabase, DeviceSchema, SyncClient, SyncQuery } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import * as Stream from "effect/Stream";

import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { Logging } from "../../infra/telemetry/Logging.ts";
import { AbsencesState } from "../absences/AbsencesState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { GradesState } from "../grades/GradesState.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Profile } from "../profile/Profile.ts";
import { Entries } from "./Entries.ts";

// "Einträge sichern" as atoms for Profil's row: what the PDF needs, read while the row shows, and
// the press that writes the file and hands it over.

export * as EntriesState from "./EntriesState.ts";

const runtime = Atom.family((accountId: string) => Atom.runtime(AccountEngine.app(accountId)));

const decode = {
  notebook: DeviceSchema.decodeView(Notebook.Row),
  course: DeviceSchema.decodeView(Course.Row),
  subject: DeviceSchema.decodeView(Subject.Row),
  teacher: DeviceSchema.decodeView(Teacher.Row),
  lesson: DeviceSchema.decodeView(Lesson.Row),
};

/** The school's courses as the PDF names them, with who taught them when (`Entries.taught`). */
const read = Effect.gen(function* () {
  const db = yield* DeviceDatabase.make;
  const [notebook] = yield* Effect.flatMap(db.select().from(Device.Notebook), decode.notebook);

  if (notebook === undefined) return new Map<string, Entries.Course>();

  const inSchool = <A extends { readonly space: string }>(rows: ReadonlyArray<A>) =>
    rows.filter((row) => row.space === notebook.schoolId);

  const subjects = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Subject), decode.subject)).map((row) => [
      row.id,
      row,
    ]),
  );

  const teachers = new Map(
    inSchool(yield* Effect.flatMap(db.select().from(Device.Teacher), decode.teacher)).map((row) => [
      row.id,
      row.displayName ?? row.shortName,
    ]),
  );

  const lessons = yield* Effect.flatMap(db.select().from(Device.Lesson), decode.lesson);
  const taught = Entries.taught(lessons, teachers);

  const courses = inSchool(yield* Effect.flatMap(db.select().from(Device.Course), decode.course));

  return new Map(
    courses.map((course): readonly [string, Entries.Course] => [
      course.id,
      {
        subject: SubjectMark.named(
          course.name,
          Option.fromNullishOr(subjects.get(course.subjectId ?? "")),
        ).subject,
        code: course.name,
        taught: taught.get(course.id) ?? [],
      },
    ]),
  );
});

const courseQuery = SyncQuery.read({
  tables: [Notebook.Row, Course.Row, Subject.Row, Teacher.Row, Lesson.Row],
  run: () => read.pipe(Effect.catchTags({ SchemaError: Effect.die })),
});

const courses = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), courseQuery)(),
);

const spaces = Atom.family((accountId: string) =>
  SyncQuery.family(runtime(accountId), SyncClient.spaces)(),
);

/** The engine is fetching rows from the server right now. */
const pulling = Atom.family((accountId: string) =>
  runtime(accountId).atom(
    Stream.unwrap(
      Effect.map(SyncClient.Service, (sync) =>
        sync.status.changes.pipe(
          Stream.map((status) => status.pulling),
          Stream.changes,
        ),
      ),
    ),
  ),
);

/**
 * What the PDF holds, from the reads the screens use, again whenever one changes. `None` without a
 * notebook, or before the device knows the time at its school.
 */
export const source = Atom.family((accountId: string) =>
  Atom.make((get) =>
    Effect.gen(function* () {
      const grades = yield* get.result(GradesState.reading(accountId));
      const homework = yield* get.result(HomeworkState.reading(accountId));
      const absences = yield* get.result(AbsencesState.reading(accountId));
      const named = yield* get.result(courses(accountId));
      const held = yield* get.result(spaces(accountId));
      const fetching = AsyncResult.getOrElse(get(pulling(accountId)), () => false);

      return Option.map(
        Option.all({ grades, homework, absences, now: get(DeviceStatus.now(accountId)) }),
        (read): Entries.Source => ({
          facts: Profile.facts(get(OnboardingState.reading(accountId))),
          grades: read.grades,
          homework: read.homework.homework,
          absences: read.absences,
          courses: named,
          now: read.now,
          synced: Arr.match(
            Arr.getSomes(held.map((space) => Option.fromNullishOr(space.syncedAt))),
            {
              onEmpty: () => Option.none(),
              onNonEmpty: (pulls) =>
                Option.some(DateTime.toEpochMillis(Arr.max(pulls, DateTime.Order))),
            },
          ),
          // A space without a version has not had its first rows yet.
          pulling: fetching || held.some((space) => space.version === null),
        }),
      );
    }),
  ),
);

/** "Einträge sichern": the PDF of what the device holds, handed over (`PdfFile.save`). */
export const save = Atom.family((accountId: string) =>
  Logging.runtime.fn((_: void, get) =>
    Effect.flatMap(
      get.result(source(accountId)),
      Option.match({
        onNone: () => Effect.void,
        onSome: (held) => PdfFile.save(get, Entries.fileName(held.now), Entries.document(held)),
      }),
    ),
  ),
);
