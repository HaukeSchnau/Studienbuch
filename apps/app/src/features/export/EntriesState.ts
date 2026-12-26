import { useAtom, useAtomRefresh, useAtomValue } from "@effect/atom-react";
import { Course, Lesson, Notebook, Subject, Teacher } from "@stu/core";
import { SubjectMark } from "@stu/domain-ui/subject/SubjectMark";
import { DeviceDatabase, DeviceSchema, SyncQuery } from "@stu/sync/client";
import * as Arr from "effect/Array";
import * as Data from "effect/Data";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as MutableRef from "effect/MutableRef";
import * as Option from "effect/Option";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Atom from "effect/reactivity/Atom";
import type * as AtomRegistry from "effect/reactivity/AtomRegistry";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { PdfFile } from "../../infra/pdf/PdfFile.ts";
import { PhotoFiles } from "../../infra/photos/PhotoFiles.ts";
import { AccountEngine } from "../../infra/runtime/AccountEngine.ts";
import { Kept } from "../../infra/runtime/Kept.ts";
import { Schema as Device } from "../../infra/sqlite/Schema.ts";
import { Logging } from "../../infra/telemetry/Logging.ts";
import { AbsenceRefused } from "../absences/AbsenceRefused.ts";
import { AbsenceReplaced } from "../absences/AbsenceReplaced.ts";
import { AbsencesState } from "../absences/AbsencesState.ts";
import { DeviceStatus } from "../device-status/DeviceStatus.ts";
import { GradeRefused } from "../grades/GradeRefused.ts";
import { GradeReplaced } from "../grades/GradeReplaced.ts";
import { GradesState } from "../grades/GradesState.ts";
import { HomeworkReplaced } from "../homework/HomeworkReplaced.ts";
import { HomeworkState } from "../homework/HomeworkState.ts";
import { Refused } from "../homework/Refused.ts";
import { OnboardingState } from "../onboarding/OnboardingState.ts";
import { Profile } from "../profile/Profile.ts";
import { RefusedEntries } from "../refusals/RefusedEntries.ts";
import { Entries } from "./Entries.ts";

// "Einträge sichern" as atoms for Profil's row and for the last step at the school's end: what the
// PDF needs, read while the button shows, and the press that writes the file and hands it over.

export * as EntriesState from "./EntriesState.ts";

const runtime = Atom.family((accountId: string) =>
  Atom.runtime(KeyValueStore.layerSql().pipe(Layer.provideMerge(AccountEngine.app(accountId)))),
);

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

/**
 * What the PDF holds, from the reads the screens use, again whenever one changes. `None` without a
 * notebook, or before the device knows the time at its school.
 */
export const source = Atom.family((accountId: string) =>
  Logging.runtime.atom((get) =>
    Effect.gen(function* () {
      const grades = yield* get.result(GradesState.reading(accountId));
      const homework = yield* get.result(HomeworkState.reading(accountId));
      const absences = yield* get.result(AbsencesState.reading(accountId));
      const named = yield* get.result(courses(accountId));
      const held = yield* get.result(DeviceStatus.spaces(accountId));
      const fetching = AsyncResult.getOrElse(get(DeviceStatus.pulling(accountId)), () => false);

      return Option.map(
        Option.all({ grades, homework, absences, now: get(DeviceStatus.now(accountId)) }),
        (read): Entries.Source => ({
          facts: Profile.facts(get(OnboardingState.reading(accountId))),
          grades: read.grades,
          homework: read.homework.homework,
          absences: read.absences,
          courses: named,
          refused: [
            ...RefusedEntries.cards(read.homework.refusals, Refused.words(read.homework)),
            ...RefusedEntries.cards(read.grades.refusals, GradeRefused.words(read.grades)),
            ...RefusedEntries.cards(
              read.absences.refusals,
              AbsenceRefused.words(read.absences, read.now.date),
            ),
          ],
          replaced: [
            ...HomeworkReplaced.all(read.homework),
            ...GradeReplaced.all(read.grades),
            ...AbsenceReplaced.all(read.absences, read.now.date),
          ].map(({ card }) => card),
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

/** How many photos the last file lacks. `again`: another try may bring them (`PhotoFiles.Read`). */
const Lacking = Schema.Struct({ missing: Schema.Int, again: Schema.Boolean });

/**
 * Kept with the account until a file is complete: the iPhone's Safari opens the PDF in the app's
 * own tab, and coming back loads the app anew.
 */
export const lacking = Atom.family((accountId: string) =>
  Kept.atom({
    runtime: runtime(accountId),
    key: "entries-lacking",
    schema: Lacking,
    empty: { missing: 0, again: false },
  }),
);

/**
 * A file that was begun and, as far as the device knows, never reached the student. `refused`: it saw
 * that fail. `photos`: the entries have some. A build that keeps another form must still read this one,
 * as `Kept` takes what it can't read for nothing kept, and "Weiter" would delete unasked.
 */
const Unfinished = Schema.Struct({
  begun: Schema.Boolean,
  refused: Schema.Boolean,
  photos: Schema.Boolean,
});

type Unfinished = typeof Unfinished.Type;

const finished: Unfinished = { begun: false, refused: false, photos: false };

const unfinished = Atom.family((accountId: string) =>
  Kept.atom({
    runtime: runtime(accountId),
    key: "entries-unfinished",
    schema: Unfinished,
    empty: finished,
  }),
);

/** The newest save, so that a platform's late word on an older one changes nothing. */
const newest = MutableRef.make(0);

/** "Einträge sichern": the PDF of what the device holds, handed over (`HandOver`). */
export const save = Atom.family((accountId: string) =>
  runtime(accountId).fn((which: "with-photos" | "without-photos", get) =>
    Effect.gen(function* () {
      // Right after a start the device has read the entries before it knows the time at the school.
      const found = yield* get
        .streamResult(source(accountId))
        .pipe(
          Stream.filter(Option.isSome),
          Stream.runHead,
          Effect.map(Option.flatten),
          Effect.timeoutOrElse({ duration: "10 seconds", orElse: () => Effect.succeedNone }),
        );

      const platform = get.registry.get(PdfFile.handOver);

      if (Option.isNone(found) || Option.isNone(platform)) return;

      const held = found.value;
      const { give, tellsWithin } = platform.value;
      const refs = Entries.photosOf(held);

      const turn = MutableRef.incrementAndGet(newest);
      const ifNewest = Effect.when(Effect.sync(() => MutableRef.get(newest) === turn));
      const begun = { begun: true, refused: false, photos: refs.length > 0 };

      // A device too full to keep a note still gets the file, its only way to save anything.
      const note = (now: Unfinished) =>
        Effect.ignore(unfinished(accountId).put(get.registry, now)).pipe(
          ifNewest,
          AccountEngine.inEngineScope,
        );

      const orRefused = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
        Effect.tapCause(effect, (cause) =>
          Effect.andThen(
            Effect.logWarning("The entries weren't saved", cause),
            note({ ...begun, refused: true }),
          ),
        );

      // Before the file: Android may end the app for want of memory, and a browser's tab may go. Nobody
      // could note it then.
      yield* note(begun);

      const { file, lacks } = yield* Effect.gen(function* () {
        const read =
          which === "with-photos" ? Option.some(yield* PhotoFiles.read(refs)) : Option.none();

        const photos = Option.getOrElse(read, (): Entries.Photos => PhotoFiles.leftOut);

        const file = yield* PdfFile.write(
          get,
          Entries.fileName(held.now),
          Entries.document(held, photos),
        );

        return {
          file,
          lacks: Option.map(read, ({ found: here, again }) => ({
            missing: refs.length - here.size,
            again,
          })),
        };
      }).pipe(orRefused);

      const settled = Effect.andThen(
        // Without the photos the student chose it, so no note says what the file lacks.
        Option.match(lacks, {
          onNone: () => Effect.void,
          onSome: (now) => Effect.ignore(lacking(accountId).put(get.registry, now)).pipe(ifNewest),
        }),
        note(finished),
      );

      // The iPhone's Safari takes the page away with the file. A phone says whether the student got it,
      // and nothing is noted about a file nobody has.
      if (tellsWithin === undefined) {
        return yield* orRefused(Effect.andThen(settled, give(file)));
      }

      // The platform may still say it once this no longer waits.
      yield* give(file).pipe(
        Effect.andThen(settled),
        orRefused,
        AccountEngine.inEngineScope,
        Effect.timeoutOption(tellsWithin),
      );
    }),
  ),
);

/**
 * Whether the last file never reached the student, as far as the device knows, until the next press.
 * `known`: the device saw it fail. Without an answer, as after the app ended midway, it can't tell.
 * Nothing until the device has read its note.
 */
export const failed = Atom.family((accountId: string) =>
  Atom.make((get) => {
    const { waiting } = get(save(accountId));

    const note = get(unfinished(accountId));

    // A note it can't read may be one.
    if (AsyncResult.isFailure(note)) {
      return AsyncResult.success(Option.some({ photos: false, known: false }));
    }

    return AsyncResult.map(note, ({ begun, refused, photos }) =>
      begun && !waiting ? Option.some({ photos, known: refused }) : Option.none(),
    );
  }),
);

/** What a press on "Einträge sichern" does now. */
export type Press = Data.TaggedEnum<{
  Loading: {};
  /** The writer didn't load, as in a browser without the offline copy, and a press loads it. */
  Reload: { readonly run: () => void };
  /** Hands the file over at once, because a browser may refuse a download that comes later. */
  Save: { readonly run: () => void };
}>;

const Press = Data.taggedEnum<Press>();

/** What `Press` goes by: the file being made, what it holds and its writer. */
const pressOf = (
  saving: Atom.Type<ReturnType<typeof save>>,
  held: Atom.Type<ReturnType<typeof source>>,
  writer: Atom.Type<typeof PdfFile.writer>,
): Press["_tag"] => {
  if (AsyncResult.isFailure(writer)) return "Reload";

  // With many photos the file takes a moment, and a second press would make it twice.
  if (saving.waiting) return "Loading";

  return AsyncResult.isSuccess(writer) && AsyncResult.isSuccess(held) && Option.isSome(held.value)
    ? "Save"
    : "Loading";
};

/** `Press` for what the device holds of `accountId`, whose reads and writer load while it shows. */
export const usePress = (accountId: string): Press => {
  const [saving, run] = useAtom(save(accountId));
  const held = useAtomValue(source(accountId));
  const writer = useAtomValue(PdfFile.writer);
  const reload = useAtomRefresh(PdfFile.writer);

  switch (pressOf(saving, held, writer)) {
    case "Reload":
      return Press.Reload({ run: reload });
    case "Save":
      return Press.Save({ run: () => run("with-photos") });
    case "Loading":
      return Press.Loading();
  }
};

/**
 * Whether the file is ready to hand over, for a question on a screen that also shows the row, which
 * loads it (`usePress`).
 */
export const isReady = (registry: AtomRegistry.AtomRegistry, accountId: string) =>
  pressOf(
    registry.get(save(accountId)),
    registry.get(source(accountId)),
    registry.get(PdfFile.writer),
  ) === "Save";

/**
 * Whether the file is being made, which nothing may delete the entries under. `save` also waits while
 * the account's engine starts, when nobody has asked for a file, so its `waiting` alone doesn't say.
 */
export const making = Atom.family((accountId: string) =>
  Atom.make(
    (get) => AsyncResult.isSuccess(get(runtime(accountId))) && get(save(accountId)).waiting,
  ),
);

/** Under "Einträge sichern" while a press only loads the writer again (`Press`). */
export const reloads = "Lädt erst mit Verbindung. Tippe, um es nochmal zu versuchen";
