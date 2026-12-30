/**
 * The `Dev` RPC group: a fresh school per call and the caller's admission to it, for the Sync Lab
 * and E2E runs, the console's lock and school exit for the accounts and schools those runs make,
 * and the last mail to an address. Every server has the handlers, because one build serves every environment, and only
 * development and preview servers answer, to a signed-in account.
 */
import { Dev } from "@stu/api/Dev";
import { CivilTime, School, Studienbuch, Timetable } from "@stu/core";
import { Ports, SyncServer } from "@stu/sync/server";
import { System } from "@stu/api/System";
import * as Clock from "effect/Clock";
import * as Crypto from "effect/Crypto";
import * as Effect from "effect/Effect";
import type * as Headers from "effect/http/Headers";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { AccountLookup } from "../account/AccountLookup.ts";
import { AccountReport } from "../account/AccountReport.ts";
import { Containment } from "../account/Containment.ts";
import { Lockouts } from "../auth/Lockouts.ts";
import { DemoAccounts } from "../demo/DemoAccounts.ts";
import { DemoSchool } from "../demo/DemoSchool.ts";
import { Deployment } from "../infra/config/Deployment.ts";
import { Mail } from "../infra/mail/Mail.ts";
import { Access } from "../school/Access.ts";
import { AccessCodes } from "../school/AccessCodes.ts";
import { SchoolExit } from "../school/SchoolExit.ts";
import { Schools } from "../school/Schools.ts";

export * as Shortcuts from "./Shortcuts.ts";

/** The grade level a dev school offers its courses to, and the one `Dev.admit` chooses. */
const gradeLevel = 11;

const subjects = [
  { id: "ma", name: "Mathematik", shortName: "MA" },
  { id: "de", name: "Deutsch", shortName: "DE" },
  { id: "en", name: "Englisch", shortName: "EN" },
];

const encodeDate = Schema.encodeEffect(CivilTime.PlainDate);

const hour = 3_600_000;

/** A lesson of each course on every weekday of `today`'s school week and the one before it. */
const lessonsAround = Effect.fn("Shortcuts.lessonsAround")(function* (today: CivilTime.PlainDate) {
  const monday = Timetable.schoolWeek(today);

  const dates = yield* Effect.forEach(
    [-7, -6, -5, -4, -3, 0, 1, 2, 3, 4],
    (days) => encodeDate(CivilTime.addDays(monday, days)),
    { concurrency: 1 },
  );

  return Object.fromEntries(
    subjects.map(({ id }, block) => {
      const courseId = Schools.simpleCourse(id);
      const start = (8 + 2 * block) * hour;

      const lessons = dates.map((date) => [
        `${courseId}-${date}`,
        {
          courseId,
          date,
          start,
          end: start + 1.5 * hour,
          teacherIds: [],
          roomIds: [],
          status: "Regular" as const,
        },
      ]);

      return [courseId, Object.fromEntries(lessons)];
    }),
  );
}, Effect.orDie);

/**
 * A school of its own under a random id, with this school year's two terms and one course of each
 * subject offered in both, and an access code for any number of sign-ups. The answer names today's
 * term. `lessons` is `Dev.createSchool`'s.
 */
export const createSchool = Effect.fn("Shortcuts.createSchool")(function* ({
  lessons,
}: {
  readonly lessons: boolean;
}) {
  const crypto = yield* Crypto.Crypto;
  const bytes = yield* Effect.orDie(crypto.randomBytes(6));
  const suffix = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  const id = School.Id.make(`dev-${suffix}`);
  const school = { name: `Schule ${suffix}`, timeZone: School.defaultTimeZone };

  const today = yield* Schools.today(school);
  const gradeLevels = [gradeLevel];
  const { data, term } = yield* Schools.simple({ id, school, today, gradeLevels, subjects });
  const taught = lessons ? { ...data, lessons: yield* lessonsAround(today) } : data;
  yield* Schools.publish(taught, Schools.removeMissing(today));

  const { code } = yield* Effect.orDie(
    // One run of the end-to-end tests signs up a handful of students to its own school.
    AccessCodes.mint({ school: id, kind: "student", maxUses: 100 }),
  );

  return Dev.School.make({
    id,
    termId: term,
    courseIds: subjects.map((subject) => Schools.simpleCourse(subject.id)),
    code,
  });
});

/** Admits the account with the course choice `choose` makes at the school, if any. */
export const admit = Effect.fn("Shortcuts.admit")(function* <R>(
  account: string,
  school: string,
  choose: (school: School.Id) => Effect.Effect<Option.Option<Schools.Choice>, never, R>,
) {
  const id = School.Id.makeOption(school);

  if (Option.isNone(id)) return yield* Dev.UnknownSchool.make({ school });

  const admitted = yield* Effect.result(Access.admit(account, id.value, yield* choose(id.value)));

  if (Result.isSuccess(admitted))
    return Dev.Admission.make({ notebook: admitted.success.notebook });

  const refusal = admitted.failure;

  if (refusal._tag === "Access.UnknownSchool") return yield* Dev.UnknownSchool.make({ school });

  if (refusal._tag === "Access.DemoAccount") return yield* Dev.DemoAccount.make({ school });

  if (refusal._tag === "Access.OtherSchool") return yield* Dev.OtherSchool.make({ school });

  // The choice is of what the school offers, which `enrollment.set` accepts.
  return yield* Effect.die(refusal);
});

/**
 * The operator's tag the group writes: the reason a `Dev.lock` keeps, by which `Dev.unlock` tells
 * its own locks from an operator's, and who recorded and deleted a dev school's exit. The console's
 * `--reason` refuses capitals, so no operator's lock carries it, unless an operator locks an
 * account `Dev.lock` locked already, which keeps the first reason (`Lockouts.add`).
 */
const devTag = "Dev";

/**
 * Locks the account as `accounts lock --confirm` does. Never a demo persona: every run's school
 * and "Anmelden als" sign in as one.
 */
const lock = Effect.fn("Shortcuts.lock")(
  function* (account: string) {
    if (yield* DemoAccounts.isDemo(account)) return yield* Dev.Persona.make();

    yield* Containment.lock(account, devTag);

    return Dev.Locked.make({ account });
  },
  Effect.catchTags({ SqlError: Effect.die }),
);

/**
 * Ends the account's lock as `accounts unlock --confirm` does, or with `only` admits that way
 * alone, if `lock` made it.
 */
const unlock = Effect.fn("Shortcuts.unlock")(
  function* (account: string, only: typeof Dev.Way.Type | undefined) {
    const lockout = yield* Lockouts.find(account);

    if (Option.isNone(lockout) || lockout.value.reason !== devTag) {
      return yield* Dev.NotLocked.make();
    }

    if (only === undefined) return yield* Effect.asVoid(Lockouts.unlock(account));

    // The lock's row names the account, and an account goes only with its lock.
    const found = yield* Effect.orDie(AccountLookup.byId(account));

    if (!(yield* AccountReport.signsInWith(found, only))) return yield* Dev.NotItsWay.make();

    yield* Lockouts.admitOnly(account, only);
  },
  Effect.catchTags({ SqlError: Effect.die, SchemaError: Effect.die }),
);

/** A school that `createSchool` made and that the deletion hasn't taken yet. */
const devSchool = Effect.fn("Shortcuts.devSchool")(function* (school: string) {
  if (!school.startsWith("dev-")) return yield* Dev.UnknownSchool.make({ school });

  return yield* Schools.idOf(school).pipe(
    Effect.catchTags({ "Schools.UnknownSchool": () => Dev.UnknownSchool.make({ school }) }),
  );
});

/**
 * Records the school's exit as `school exit record` does, with the deletion due today, which the
 * school asked for (`--earlier`), so that the deletion may follow at once.
 */
const record = Effect.fn("Shortcuts.record")(function* (id: School.Id) {
  const row = yield* Schools.row(id);
  const today = School.today(Option.getOrUndefined(row), yield* Clock.currentTimeMillis);

  yield* SchoolExit.record(id, {
    choice: "delete",
    instructedOn: today,
    endsOn: today,
    earlier: true,
    by: devTag,
  }).pipe(
    // A dev school is never the demo school, an exit due on its instruction's day is never too
    // soon, and a deletion that started has taken the school away from `devSchool` unless it
    // crashed, which is a defect here.
    Effect.orDie,
  );
});

const recordExit = Effect.fn("Shortcuts.recordExit")(
  function* (school: string) {
    yield* record(yield* devSchool(school));
  },
  Effect.catchTags({ SqlError: Effect.die }),
);

/** Takes the school's exit back as `school exit cancel` does. */
const cancelExit = Effect.fn("Shortcuts.cancelExit")(
  function* (school: string) {
    // Only a deletion under way refuses, as in `recordExit`.
    yield* Effect.orDie(SchoolExit.cancel(yield* devSchool(school)));
  },
  Effect.catchTags({ SqlError: Effect.die }),
);

/**
 * Deletes the school as `school exit delete --confirm` does, after `record` records its exit due
 * today, replacing any on record.
 */
const deleteSchool = Effect.fn("Shortcuts.deleteSchool")(
  function* (school: string) {
    const id = yield* devSchool(school);
    yield* record(id);
    // With the exit due today, only a crashed deletion or one that missed rows refuses.
    yield* Effect.orDie(SchoolExit.erase(id, devTag));
  },
  Effect.catchTags({ SqlError: Effect.die }),
);

export const handlers = Dev.Rpcs.toLayer(
  Effect.gen(function* () {
    const { environment } = yield* Deployment.Current;
    const sessions = yield* Ports.SessionResolver;

    /** The calling account, on a development or preview server only. */
    const caller = Effect.fn("Shortcuts.caller")(function* (headers: Headers.Headers) {
      if (!System.isDevelopmentOrPreview(environment)) return yield* Dev.Unavailable.make();

      const session = yield* sessions.resolve(headers);

      if (Option.isNone(session)) return yield* Dev.SignedOut.make();

      return session.value.accountId;
    });

    return Dev.Rpcs.of({
      "Dev.createSchool": (options, { headers }) =>
        Effect.andThen(caller(headers), createSchool(options)),
      "Dev.admit": ({ school }, { headers }) =>
        Effect.flatMap(caller(headers), (account) =>
          admit(account, school, (id) => Schools.offered(id, gradeLevel)),
        ),
      "Dev.admitToDemoSchool": (_, { headers }) =>
        Effect.flatMap(caller(headers), (account) =>
          // Every course on offer would be three of Mathematik at once.
          admit(account, DemoSchool.id, (id) =>
            Effect.map(
              Schools.currentTerm(id),
              Option.map((term) => DemoSchool.choice(DemoSchool.personas.lena, term)),
            ),
          ),
        ),
      "Dev.lock": (_, { headers }) => Effect.flatMap(caller(headers), lock),
      "Dev.unlock": ({ account, only }, { headers }) =>
        Effect.andThen(caller(headers), unlock(account, only)),
      "Dev.recordExit": ({ school }, { headers }) =>
        Effect.andThen(caller(headers), recordExit(school)),
      "Dev.cancelExit": ({ school }, { headers }) =>
        Effect.andThen(caller(headers), cancelExit(school)),
      "Dev.deleteSchool": ({ school }, { headers }) =>
        Effect.andThen(caller(headers), deleteSchool(school)),
      "Dev.lastMail": ({ to }, { headers }) =>
        Effect.andThen(
          caller(headers),
          Effect.flatMap(
            Mail.lastTo(to),
            Option.match({ onNone: () => Dev.NoMail.make(), onSome: Effect.succeed }),
          ),
        ),
    });
  }),
).pipe(Layer.provide(SyncServer.writers(Studienbuch.schema)));
